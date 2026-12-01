// Runs are memory only, so a force quit, crash or OOM leaves dev servers
// running and holding their ports. Every spawn is recorded until its exit, and
// the next boot sweeps the leftovers. The record is disposable and never fails
// a boot, spawn or exit. A recorded pid may since have been recycled, so
// RunningScripts.survivors must prove it is still ours, and every inconclusive
// answer leaves the process alone.
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import type { OrphanScriptReport } from "@shigomori/contracts/schemas";
import * as ProcessTable from "@shigomori/engine/ProcessTable";
import * as RunningScripts from "@shigomori/engine/RunningScripts";
import * as Processes from "@shigomori/engine/processes";
import * as ProcessTrees from "./ProcessTrees";

// Shorter than the interactive grace: this runs at boot, and a script that
// ignores the stop shouldn't hold the sweep open.
const ORPHAN_GRACE_MS = 2_000;
const EXIT_POLL_MS = 100;

type RecordedScript = RunningScripts.RunningScript;

// Polls: these processes are no longer our children, so there is no exit event.
const exitOf = (pid: number) =>
  Processes.pidAlive(pid).pipe(
    Effect.repeat({
      schedule: Schedule.spaced(Duration.millis(EXIT_POLL_MS)),
      while: (alive) => alive,
    }),
    Effect.delay(Duration.millis(EXIT_POLL_MS)),
  );

// A lifecycle script's group is the dead app's, which its other leftovers
// share, so only its own tree is stopped.
const killOrphan = Effect.fnUntraced(function* (record: RecordedScript) {
  const trees = yield* ProcessTrees.ProcessTrees;
  return yield* trees.stop(
    { pid: record.pid, ownGroup: record.groupLeader },
    {
      how: "stop",
      graceMs: ORPHAN_GRACE_MS,
      endMs: ORPHAN_GRACE_MS,
      exited: exitOf(record.pid),
      name: "orphaned script",
    },
  );
});

// Killed rather than adopted: their stdio pipes died with the old host, so
// there is no output to restore, and killing frees the ports the next run
// needs.
const reapOrphans = Effect.fnUntraced(function* (
  records: readonly RecordedScript[],
) {
  const ours = yield* RunningScripts.survivors(records);
  if (ours.length === 0) return { stopped: 0 } satisfies OrphanScriptReport;
  const outcomes = yield* Effect.forEach(ours, killOrphan, {
    concurrency: "unbounded",
  });
  const stopped = outcomes.filter(Boolean).length;
  yield* Effect.logWarning(
    `[scripts] stopped ${stopped} of ${ours.length} script(s) left running by a previous session`,
  );
  return { stopped } satisfies OrphanScriptReport;
});

// Another live instance's records are not ours: a dev build aimed at the
// packaged data dir would otherwise kill the other's live scripts.
export class OrphanSweep extends Context.Service<
  OrphanSweep,
  {
    // Waits for the sweep rather than sampling it: the window often loads
    // before a survivor has finished dying, and an empty report would drop the
    // notice. Later asks answer nothing stopped.
    readonly takeReport: Effect.Effect<OrphanScriptReport>;
    // One whose birth can't be read goes unrecorded, as the sweep could never
    // prove it ours.
    readonly record: (
      script: Omit<RecordedScript, "ownerPid" | "startedAt">,
      exit: Effect.Effect<unknown>,
    ) => Effect.Effect<void>;
  }
>()("sm/host/OrphanSweep") {}

const recordFailure = (what: string) =>
  Effect.ignoreCause({
    log: "Warn",
    message: `[scripts] couldn't ${what} running scripts`,
  });

export const layer = Layer.effect(
  OrphanSweep,
  Effect.gen(function* () {
    const recorded = yield* RunningScripts.RunningScripts;
    const processTable = yield* ProcessTable.ProcessTable;
    const scope = yield* Effect.scope;
    const ownerPid = process.pid;
    // A live instance's records are running right now, with a window attached.
    const left = yield* recorded.list.pipe(
      Effect.map((records) =>
        records.filter(
          (record) =>
            record.ownerPid === ownerPid ||
            !Processes.isPidAlive(record.ownerPid),
        ),
      ),
      Effect.tap((records) => recorded.remove(records.map((r) => r.runId))),
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "[scripts] couldn't read running scripts",
          cause,
        ).pipe(Effect.as([])),
      ),
    );
    const done = yield* Deferred.make<OrphanScriptReport>();
    yield* reapOrphans(left).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("[scripts] orphan sweep failed", cause).pipe(
          Effect.as({ stopped: 0 }),
        ),
      ),
      Effect.flatMap((report) => Deferred.succeed(done, report)),
      Effect.forkScoped,
    );
    const reported = yield* Ref.make(false);
    return OrphanSweep.of({
      takeReport: Ref.getAndSet(reported, true).pipe(
        Effect.flatMap((was) =>
          was ? Effect.succeed({ stopped: 0 }) : Deferred.await(done),
        ),
        Effect.withSpan("OrphanSweep.takeReport"),
      ),
      record: Effect.fn("OrphanSweep.record")(function* (
        script: Omit<RecordedScript, "ownerPid" | "startedAt">,
        exit: Effect.Effect<unknown>,
      ) {
        const startedAt = yield* processTable.startedAt(script.pid);
        if (Option.isNone(startedAt)) return;
        yield* recorded
          .add({ ...script, ownerPid, startedAt: startedAt.value })
          .pipe(recordFailure("record"));
        yield* exit.pipe(
          Effect.andThen(recorded.remove([script.runId])),
          recordFailure("update"),
          Effect.forkIn(scope),
        );
      }),
    });
  }),
);
