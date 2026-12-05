import { randomUUID } from "node:crypto";
import { messageOf } from "@shigomori/engine/errorDocument";
import {
  type EndedScript,
  type RunningScript,
  runScriptName,
  type ScriptEvent,
  type ScriptFeedEvent,
  scriptErrorLine,
  type ScriptRunSlot,
} from "@shigomori/contracts/schemas";
import { scriptEnvOf, UNATTENDED_ENV } from "@shigomori/contracts/scriptEnv";
import * as Shells from "@shigomori/engine/Shells";
import type * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { EngineChanges } from "../Engine";
import { makeHistory } from "../terminals/history";
import { OrphanSweep } from "./OrphanSweep";
import * as ProcessTrees from "./ProcessTrees";
import { ScriptChanges } from "./ScriptChanges";
import { type PtyHandle, ScriptRuns, UNKILLABLE_WAIT_MS } from "./ScriptRuns";
import {
  type RunArgs,
  type RunningScriptWorktree,
  ScriptRefusedError,
} from "./documents";

const DEFAULT_GRACE_MS = 3_000;
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 40;
const OUTPUT_FLUSH_MS = 16;
const OUTPUT_FLUSH_BYTES = 64 * 1024;
// A follower this far behind loses its oldest chunks and attaches again after
// the last one it got.
const FOLLOWER_BACKLOG = 512;

function exitSentinel(code: number | null): string {
  if (code === null) return "\r\n\x1b[2m── stopped ──\x1b[0m\r\n";
  if (code === 0) return "\r\n\x1b[2m── done ──\x1b[0m\r\n";
  return `\r\n\x1b[31m── exit ${code} ──\x1b[0m\r\n`;
}

interface Feed {
  write: (data: string) => void;
  end: (code: number | null) => void;
  follow: (after: number | undefined) => Stream.Stream<ScriptFeedEvent>;
}

// Followers join and chunks land in the same turn, so a follower's history
// and what it hears after meet with no gap and no repeat.
function makeFeed(): Feed {
  const history = makeHistory(0);
  const followers = new Set<Queue.Enqueue<ScriptFeedEvent, Cause.Done>>();
  let seq = 0;
  let exit: Extract<ScriptFeedEvent, { kind: "exit" }> | undefined;
  const write = (data: string) => {
    seq += 1;
    history.append(seq, data);
    for (const follower of followers) {
      Queue.offerUnsafe(follower, { kind: "output", data, seq });
    }
  };
  return {
    write,
    end: (code) => {
      write(exitSentinel(code));
      exit = { kind: "exit", code };
      for (const follower of followers) {
        Queue.offerUnsafe(follower, exit);
        Queue.endUnsafe(follower);
      }
      followers.clear();
    },
    follow: (after) =>
      Stream.callback<ScriptFeedEvent>(
        (queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const since =
                after === undefined ? undefined : history.since(after);
              Queue.offerUnsafe(queue, {
                kind: "history",
                ...(since ?? history.all()),
                reset: since === undefined,
              });
              if (exit === undefined) followers.add(queue);
              else {
                Queue.offerUnsafe(queue, exit);
                Queue.endUnsafe(queue);
              }
            }),
            () => Effect.sync(() => followers.delete(queue)),
          ),
        { bufferSize: FOLLOWER_BACKLOG, strategy: "sliding" },
      ),
  };
}

interface Run {
  readonly runId: string;
  readonly projectId: string;
  readonly worktreeId: string;
  readonly slot: ScriptRunSlot;
  readonly startedAt: number;
  readonly interactive: boolean;
  readonly feed: Feed;
  exited: boolean;
  cancelling: boolean;
  done: Promise<void>;
  stop: (graceMs: number) => Effect.Effect<unknown>;
  stopNow: Effect.Effect<void>;
  // Call before writing anything else so it stays ordered after buffered
  // output.
  flushOutput: () => void;
}

interface PtyRun extends Run {
  pty: PtyHandle;
  // Stored alongside the hash-derived id so deleted worktrees can still be
  // named and probed.
  worktreeName: string;
  worktreePath: string;
}

interface LifecycleRun extends Run {
  settle: () => void;
}

type Ended = EndedScript & { readonly feed: Feed };

export interface LifecycleRuns {
  readonly forward: (event: ScriptEvent) => void;
  readonly end: () => void;
}

const listed = (run: Run): RunningScript => ({
  runId: run.runId,
  projectId: run.projectId,
  worktreeId: run.worktreeId,
  slot: run.slot,
  startedAt: run.startedAt,
  interactive: run.interactive,
});

const slotOf = (run: Pick<Run, "worktreeId" | "slot">) =>
  `${run.worktreeId} ${run.slot.kind} ${runScriptName(run.slot)}`;

export const makeRuns = ({
  env: baseEnv,
}: {
  readonly env: () => NodeJS.ProcessEnv;
}) =>
  Effect.gen(function* () {
    const scriptRuns = yield* ScriptRuns;
    const sweep = yield* OrphanSweep;
    const { announce } = yield* ScriptChanges;
    const trees = yield* ProcessTrees.ProcessTrees;
    const shells = yield* Shells.Shells;
    const clock = yield* Clock.Clock;
    const changes = yield* EngineChanges;
    let quitting = false;
    const ptyRuns = new Map<string, PtyRun>();
    const lifecycle = new Map<string, LifecycleRun>();
    // The last run of each slot, once it ended.
    const ended = new Map<string, Ended>();
    const runFork = yield* FiberSet.makeRuntime<never>();

    const began = (run: Run) => {
      ended.delete(slotOf(run));
      announce();
    };
    const finished = (run: Run, code: number | null) => {
      run.exited = true;
      run.feed.end(code);
      ended.set(slotOf(run), {
        ...listed(run),
        code,
        endedAt: clock.currentTimeMillisUnsafe(),
        feed: run.feed,
      });
      announce();
    };
    const forget = (gone: (run: Ended) => boolean) => {
      let forgot = false;
      for (const [slot, run] of ended) {
        if (gone(run)) forgot = ended.delete(slot);
      }
      if (forgot) announce();
    };

    const killRecord = Effect.fnUntraced(function* (
      record: Run,
      opts: { readonly graceMs?: number; readonly reason: string },
    ) {
      if (record.exited) return;
      if (record.cancelling) {
        // Bound the wait so an unkillable child cannot wedge concurrent
        // callers.
        yield* ProcessTrees.exitedWithin(
          Effect.promise(() => record.done),
          DEFAULT_GRACE_MS + UNKILLABLE_WAIT_MS,
        );
        return;
      }
      record.cancelling = true;
      record.flushOutput();
      record.feed.write(`\r\n\x1b[2m[${opts.reason}]\x1b[0m\r\n`);
      yield* record.stop(opts.graceMs ?? DEFAULT_GRACE_MS);
    });

    const lifecycleRuns = Effect.sync((): LifecycleRuns => {
      const own = new Set<string>();
      const drop = (runId: string): LifecycleRun | undefined => {
        const run = lifecycle.get(runId);
        if (!run) return undefined;
        run.settle();
        lifecycle.delete(runId);
        own.delete(runId);
        return run;
      };
      return {
        forward: (event) => {
          if (event.kind === "started") {
            const { pid } = event;
            let settle!: () => void;
            const done = new Promise<void>((resolve) => {
              settle = resolve;
            });
            // One that never spawned has nothing to stop.
            const tree = pid === undefined ? null : { pid, ownGroup: false };
            const run: LifecycleRun = {
              runId: event.runId,
              projectId: event.projectId,
              worktreeId: event.worktreeId,
              slot: event.slot,
              startedAt: clock.currentTimeMillisUnsafe(),
              interactive: false,
              feed: makeFeed(),
              exited: false,
              cancelling: false,
              done,
              stop: (graceMs) =>
                tree === null
                  ? Effect.void
                  : trees.stop(tree, {
                      how: "stop",
                      graceMs,
                      endMs: UNKILLABLE_WAIT_MS,
                      exited: Effect.promise(() => done),
                      name: "lifecycle script",
                    }),
              stopNow: tree === null ? Effect.void : trees.stopNow(tree),
              flushOutput: () => {},
              settle,
            };
            lifecycle.set(event.runId, run);
            own.add(event.runId);
            if (pid !== undefined && event.command !== undefined) {
              runFork(
                sweep.record(
                  {
                    runId: event.runId,
                    pid,
                    groupLeader: false,
                    projectId: event.projectId,
                    worktreeId: event.worktreeId,
                    command: event.command,
                  },
                  Effect.promise(() => done),
                ),
              );
            }
            began(run);
            return;
          }
          const run = lifecycle.get(event.runId);
          if (!run) return;
          if (event.kind === "data") run.feed.write(event.data);
          else if (event.kind === "error") {
            run.feed.write(scriptErrorLine(event.data));
          } else {
            drop(event.runId);
            finished(run, run.cancelling ? null : event.code);
          }
        },
        end: () => {
          for (const runId of own) {
            const run = drop(runId);
            if (run) finished(run, null);
          }
        },
      };
    });

    // The delete stops its scripts once, so a run started after would keep a
    // dev server running in a folder being removed. Mid-create it would run
    // before its setup finished.
    const refusal = (worktreeId: string, projectId: string): string | null => {
      if (quitting)
        return "App is shutting down; refusing to start a new script.";
      const hold = changes.holding({ projectId, worktreeId });
      if (hold === undefined) return null;
      if (hold.busy.kind === "create")
        return "This worktree is still being set up.";
      if (hold.ids.worktreeId === undefined)
        return "This project is being removed.";
      return hold.busy.kind === "remove"
        ? "This worktree is being deleted."
        : "This worktree is being moved.";
    };

    const start = Effect.fn("Scripts.start")(function* (args: RunArgs) {
      const { worktree, project } = args.context;
      const refused = refusal(worktree.id, project.id);
      if (refused !== null) {
        return yield* new ScriptRefusedError({ reason: refused });
      }
      const runId = randomUUID();

      // Omit data dir pin so child processes launched by the script do not
      // inherit it.
      const env = {
        ...baseEnv(),
        ...UNATTENDED_ENV,
        COLORTERM: "truecolor",
        ...scriptEnvOf(args.context, runScriptName(args.slot)),
      };

      const { pty, close } = yield* scriptRuns
        .open({
          shell: yield* shells.script,
          command: args.command,
          cwd: worktree.path,
          env,
          cols: DEFAULT_COLS,
          rows: DEFAULT_ROWS,
        })
        .pipe(
          Effect.tapError((error) =>
            error.reason === "failed"
              ? Effect.logWarning(
                  `[scripts] the PTY did not start: ${messageOf(error.cause)}`,
                )
              : Effect.void,
          ),
        );
      const startedAt = yield* Clock.currentTimeMillis;
      // Re-check after spawn in case a concurrent delete already swept this
      // worktree.
      const refusedNow = refusal(worktree.id, project.id);
      if (refusedNow !== null) {
        yield* close({ graceMs: DEFAULT_GRACE_MS, wait: true });
        return yield* new ScriptRefusedError({ reason: refusedNow });
      }

      const feed = makeFeed();
      let pendingOutput = "";
      let flushTimer: NodeJS.Timeout | null = null;
      const flushOutput = () => {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (!pendingOutput) return;
        const data = pendingOutput;
        pendingOutput = "";
        feed.write(data);
      };

      let resolveDone: () => void;
      const done = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });

      const record: PtyRun = {
        runId,
        pty,
        projectId: project.id,
        worktreeId: worktree.id,
        slot: args.slot,
        worktreeName: worktree.name,
        worktreePath: worktree.path,
        startedAt,
        interactive: true,
        exited: false,
        cancelling: false,
        done,
        feed,
        stop: (graceMs) => close({ graceMs, wait: true }),
        stopNow: Effect.suspend(() => close({ graceMs: 0, wait: false })),
        flushOutput,
      };
      ptyRuns.set(runId, record);
      began(record);

      pty.onData((data) => {
        pendingOutput += data;
        if (pendingOutput.length >= OUTPUT_FLUSH_BYTES) flushOutput();
        else if (!flushTimer) {
          flushTimer = setTimeout(flushOutput, OUTPUT_FLUSH_MS);
        }
      });

      pty.onError((error) => {
        flushOutput();
        feed.write(scriptErrorLine(messageOf(error)));
      });

      pty.onExit(({ exitCode, signal }) => {
        // Report null on cancel or signal so the UI shows stopped instead of
        // failed.
        const wasSignal = signal !== undefined && signal !== 0;
        const reported = record.cancelling || wasSignal ? null : exitCode;
        flushOutput();
        ptyRuns.delete(runId);
        finished(record, reported);
        resolveDone();
      });

      // Record after attaching listeners because a fast command can exit before
      // the store write finishes.
      yield* pty.started;
      yield* sweep.record(
        {
          runId,
          pid: pty.pid,
          groupLeader: true,
          projectId: record.projectId,
          worktreeId: record.worktreeId,
          command: args.command,
        },
        pty.exit,
      );

      return runId;
    });

    const write = (runId: string, data: string): void => {
      try {
        ptyRuns.get(runId)?.pty.write(data);
      } catch {}
    };
    const resize = (runId: string, cols: number, rows: number): void => {
      try {
        ptyRuns.get(runId)?.pty.resize(cols, rows);
      } catch {}
    };

    const cancel = Effect.fn("Scripts.cancel")(function* (runId: string) {
      const record = ptyRuns.get(runId) ?? lifecycle.get(runId);
      if (!record) return false;
      yield* killRecord(record, { reason: "Cancelled by user" });
      return true;
    });

    const live = () => [...ptyRuns.values()];
    // Include lifecycle runs because their shells are not group leaders and
    // would orphan children.
    const everyRun = (): ReadonlyArray<Run> => [
      ...live(),
      ...lifecycle.values(),
    ];

    const stopEach = (
      records: ReadonlyArray<Run>,
      reason: string,
      graceMs?: number,
    ) =>
      Effect.forEach(
        records,
        (record) => killRecord(record, { reason, graceMs }),
        { concurrency: "unbounded", discard: true },
      );
    const stopMatching = (
      predicate: (record: PtyRun) => boolean,
      reason: string,
    ) => stopEach(live().filter(predicate), reason);

    const worktrees = (): ReadonlyArray<RunningScriptWorktree> => {
      const byWorktree = new Map<string, RunningScriptWorktree>();
      for (const record of live()) {
        const existing = byWorktree.get(record.worktreeId);
        byWorktree.set(record.worktreeId, {
          projectId: record.projectId,
          worktreeId: record.worktreeId,
          worktreeName: record.worktreeName,
          worktreePath: record.worktreePath,
          scriptCount: (existing?.scriptCount ?? 0) + 1,
        });
      }
      return [...byWorktree.values()];
    };

    const running = (): ReadonlyArray<RunningScript> =>
      everyRun()
        .map(listed)
        .toSorted((a, b) => a.startedAt - b.startedAt);

    return {
      start,
      write,
      resize,
      cancel,
      running,
      list: () => ({
        runs: running(),
        ended: [...ended.values()].map(({ feed: _feed, ...run }) => run),
      }),
      // Empty for a run this host does not know.
      follow: (runId: string, after: number | undefined) =>
        (
          ptyRuns.get(runId) ??
          lifecycle.get(runId) ??
          [...ended.values()].find((run) => run.runId === runId)
        )?.feed.follow(after) ?? Stream.empty,
      clear: (runId: string) => forget((run) => run.runId === runId),
      // Its checkout is gone, and another at that path would take its id.
      forgetWorktree: (worktreeId: string) =>
        forget((run) => run.worktreeId === worktreeId),
      forgetProjects: (gone: (projectId: string) => boolean) =>
        forget((run) => gone(run.projectId)),
      worktrees,
      endedWorktrees: () => [
        ...new Map(
          [...ended.values()].map(({ projectId, worktreeId }) => [
            worktreeId,
            { projectId, worktreeId },
          ]),
        ).values(),
      ],
      runningIn: (worktreeId: string) =>
        live().filter((record) => record.worktreeId === worktreeId).length,
      lifecycleRuns,
      stopWorktree: Effect.fn("Scripts.stopWorktree")((worktreeId: string) =>
        stopMatching((r) => r.worktreeId === worktreeId, "Worktree removed"),
      ),
      stopProject: Effect.fn("Scripts.stopProject")((projectId: string) =>
        stopMatching((r) => r.projectId === projectId, "Project removed"),
      ),
      stopRuns: Effect.fn("Scripts.stopRuns")((runIds: ReadonlySet<string>) =>
        stopMatching((r) => runIds.has(r.runId), "Project removed"),
      ),
      stopAll: Effect.fn("Scripts.stopAll")(
        (options: { readonly graceMs?: number } = {}) =>
          stopEach(everyRun(), "App quit", options.graceMs),
      ),
      // Fire-and-forget for update-install quit so the kill chain does not
      // block the installer.
      stopAllNow: Effect.suspend(() =>
        Effect.forEach(everyRun(), (record) => record.stopNow, {
          discard: true,
        }),
      ),
      count: () => ptyRuns.size + lifecycle.size,
      refuseNew: Effect.sync(() => {
        quitting = true;
      }),
    };
  });

export type Runs = Effect.Success<ReturnType<typeof makeRuns>>;
