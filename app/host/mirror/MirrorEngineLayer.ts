import { errorMessageOf } from "@shigomori/contracts/errors";
import { gitContract } from "@shigomori/contracts/modules/git";
import { hubContract } from "@shigomori/contracts/modules/hub";
import { MirrorWorktreePayloadSchema } from "@shigomori/contracts/modules/mirror";
import { ProjectScopedPayloadSchema } from "@shigomori/contracts/schemas/payloads";
import * as MirrorAgreements from "@shigomori/engine/MirrorAgreements";
import * as MirrorHistoryStore from "@shigomori/engine/MirrorHistory";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import * as Worktrees from "@shigomori/engine/Worktrees";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { messageOf } from "@shigomori/engine/errorDocument";
import { PeerReach } from "@host/ipc/PeerReach";
import type { MirrorStatus } from "@shigomori/contracts/modules/mirror";
import * as HostAccount from "@host/lib/HostAccount";
import * as HostPushes from "@host/lib/HostPushes";
import * as Sharing from "@host/lib/Sharing";
import { wroteForest } from "@host/lib/storeChanges";
import { makeGitFollower } from "./gitFollow";
import { ownMirrorHereBlocker } from "./MirrorGateway";
import { createMirrorHistory } from "./history";
import * as MirrorDaemon from "./MirrorDaemon";
import {
  type MirrorCreateInput,
  MirrorEngine,
  MirrorError,
} from "./MirrorEngine";
import { MirrorLedger } from "./MirrorLedger";
import {
  LEFT_ACCOUNT_DETAIL,
  MIRROR_LABEL_LOCAL_PROJECT,
  mirrorSessions,
} from "./registry";

// Bounds sign-out sweep so a stuck daemon request cannot block leaving the
// account.
const LEAVE_ACCOUNT_LIMIT = "5 seconds";

// Statuses worth auto-resuming on reconnect. Halted sessions wait for user
// action.
const LINK_LOST: ReadonlySet<MirrorStatus> = new Set([
  "disconnected",
  "connecting-local",
  "connecting-remote",
]);

const isProjectScoped = Schema.is(ProjectScopedPayloadSchema);
const decodeMirrorWorktree = Schema.decodeUnknownOption(
  MirrorWorktreePayloadSchema,
);

type Bookkeeping =
  | PeerReach
  | Effect.Services<MirrorLedger["Service"]["settleMirrorBookkeeping"]>;

const make = Effect.gen(function* () {
  const daemon = yield* MirrorDaemon.MirrorDaemon;
  const pushes = yield* HostPushes.HostPushes;
  const account = yield* HostAccount.HostAccount;
  const reach = yield* PeerReach;
  const ledger = yield* MirrorLedger;
  const runFork = yield* FiberSet.makeRuntime<never>();
  const context = yield* Effect.context<Bookkeeping>();
  const withEngine = <A, E>(
    effect: Effect.Effect<A, E, Bookkeeping | MirrorEngine>,
  ) =>
    Effect.suspend(() =>
      effect.pipe(
        Effect.provideService(MirrorEngine, engine),
        Effect.provideContext(context),
      ),
    );

  const threads = yield* MirrorHistoryStore.MirrorHistory;
  const saved = yield* threads.load;
  const writes = yield* Semaphore.make(1);
  const history = createMirrorHistory({
    threads: saved,
    save: (events) => {
      runFork(writes.withPermit(threads.save(events)));
    },
    onChange: ledger.changed,
  });

  const worktrees = yield* Worktrees.Worktrees;
  const carried = new Map<string, string>();
  const carryRekeys = Effect.gen(function* () {
    for (const [from, to] of yield* worktrees.movedIds) {
      if (carried.get(from) === to) continue;
      carried.set(from, to);
      history.move(from, to);
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("[mirror] a worktree's re-key went unread", cause),
    ),
  );
  const stored = yield* (yield* StoreChanges.StoreChanges).subscribe;
  yield* carryRekeys.pipe(
    Effect.andThen(
      stored.pipe(
        Stream.filter((tables) => tables.has("wt_moves")),
        Stream.runForEach(() => carryRekeys),
      ),
    ),
    Effect.forkScoped,
  );

  const switches = yield* Effect.context<
    HostAccount.HostAccount | Sharing.Sharing
  >();
  const follower = yield* makeGitFollower({
    sessions: mirrorSessions(daemon),
    fresh: daemon.fresh,
    switchedOff: ownMirrorHereBlocker.pipe(
      Effect.map((refusal) => refusal !== undefined),
      Effect.provide(switches),
    ),
    followDescription: true,
    agreedStore: yield* MirrorAgreements.MirrorAgreements,
    onChange: () => {
      ledger.changed();
      runFork(observeHistory);
    },
    onCopyGone: (session) =>
      runFork(Effect.ignore(withEngine(ledger.endMirrorIfCopyGone(session)))),
    onLocalApplied: (projectId) =>
      pushes.publishUnsafe(gitContract, "projectChanged", { projectId }),
  });

  const moved = yield* HostPushes.payloads(gitContract, "projectChanged");
  yield* moved.pipe(
    Stream.runForEach(({ projectId }) =>
      Effect.sync(() => follower.onLocalProjectChanged(projectId)),
    ),
    Effect.forkScoped,
  );
  // A store write names no worktree (for example, sm describe updating a
  // title), so notify every mirrored project to trigger a follow pass.
  const written = yield* (yield* StoreChanges.StoreChanges).subscribe;
  yield* written.pipe(
    Stream.filter(wroteForest),
    Stream.runForEach(() =>
      Effect.gen(function* () {
        const mirrored = new Set(
          (yield* daemon.sessions)
            .map((session) => session.labels[MIRROR_LABEL_LOCAL_PROJECT])
            .filter((projectId) => projectId !== undefined),
        );
        for (const projectId of mirrored) {
          yield* pushes.publish(gitContract, "projectChanged", { projectId });
        }
      }),
    ),
    Effect.forkScoped,
  );
  const peerPushes = yield* HostPushes.payloads(hubContract, "peerPush");
  yield* peerPushes.pipe(
    Stream.runForEach(({ deviceId, channel, payload }) =>
      Effect.sync(() => {
        if (channel === "git:projectChanged" && isProjectScoped(payload)) {
          follower.onPeerProjectChanged(deviceId, payload.projectId);
        } else if (channel === "mirror:gitChanged") {
          const worktree = decodeMirrorWorktree(payload);
          if (Option.isSome(worktree)) {
            follower.onPeerWorktreeChanged(
              deviceId,
              worktree.value.projectId,
              worktree.value.worktreeId,
            );
          }
        }
      }),
    ),
    Effect.forkScoped,
  );

  let restarted = false;
  const observeHistory = Effect.gen(function* () {
    if (!(yield* daemon.fresh)) {
      restarted = true;
      return;
    }
    if (restarted) {
      restarted = false;
      history.restarted();
    }
    history.observe(yield* mirrorSessions(daemon), (session) =>
      follower.statusOf(session),
    );
  });

  const fromDaemon = Effect.mapError(
    (error: MirrorDaemon.MirrorDaemonError) =>
      new MirrorError({ reason: error.message }),
  );

  const create = Effect.fn("MirrorEngine.create")(function* (
    input: MirrorCreateInput,
  ) {
    // A slow start can straddle a sign-out after the sweep already ran.
    if ((yield* account.current).facts === null) {
      return yield* new MirrorError({
        reason: "This device is signed out, so it cannot mirror.",
      });
    }
    return yield* fromDaemon(daemon.create(input));
  });

  // Pause rather than terminate the old session first so a failed create leaves
  // the mirror intact instead of gone. whileRecreating shields it from cleanup
  // sweeps.
  const recreate = Effect.fn("MirrorEngine.recreate")(
    (session: string, input: MirrorCreateInput) =>
      ledger.whileRecreating(
        session,
        Effect.gen(function* () {
          const next = yield* Effect.acquireUseRelease(
            fromDaemon(daemon.pause(session)),
            () => create(input),
            (_, exit) =>
              Exit.isSuccess(exit)
                ? Effect.void
                : Effect.ignoreCause(daemon.resume(session), {
                    log: "Warn",
                    message: "[mirror] the paused session didn't resume",
                  }),
          );
          yield* fromDaemon(daemon.terminate(session)).pipe(
            Effect.catch((error) =>
              Effect.flatMap(daemon.sessions, (sessions) =>
                sessions.some((raw) => raw.session === session)
                  ? Effect.fail(error)
                  : Effect.void,
              ),
            ),
          );
          follower.rename(session, next);
          return next;
        }),
      ),
  );

  // Forget agreement even on failure so entries do not leak past a dead
  // session.
  const terminate = Effect.fn("MirrorEngine.terminate")((session: string) =>
    fromDaemon(daemon.terminate(session)).pipe(
      Effect.asVoid,
      Effect.ensuring(Effect.sync(() => follower.forget(session))),
    ),
  );

  const reaped = new Set<string>();
  const reapOrphanedTransfers = Effect.gen(function* () {
    if (!(yield* daemon.fresh)) return;
    yield* Effect.forEach(
      (yield* daemon.sessions).filter(
        (session) =>
          ledger.isOrphanedTransfer(session) && !reaped.has(session.session),
      ),
      (session) => {
        reaped.add(session.session);
        return terminate(session.session).pipe(
          Effect.catch((error) =>
            Effect.sync(() => reaped.delete(session.session)).pipe(
              Effect.andThen(
                Effect.logWarning(
                  `[mirror] could not end an orphaned transfer session: ${error.message}`,
                ),
              ),
            ),
          ),
        );
      },
      { discard: true },
    );
  });

  // The daemon restores persisted sessions on startup. Sweep them once account
  // status is reported if signed out. Each session is asked about once, so the
  // snapshots while it ends do not end it again.
  const endAll = withEngine(
    ledger.endMirrorsWithPeers(() => false, LEFT_ACCOUNT_DETAIL),
  );
  const asked = new Set<string>();
  const endSignedOut = Effect.gen(function* () {
    const { reported, facts } = yield* account.current;
    if (!reported || !(yield* daemon.fresh)) return;
    const unasked = (yield* daemon.sessions).filter(
      (raw) => !asked.has(raw.session),
    );
    if (unasked.length === 0) return;
    for (const raw of unasked) asked.add(raw.session);
    if (facts === null) runFork(Effect.ignore(endAll));
  });
  yield* account.changes.pipe(
    Stream.filter((current) => current.reported),
    Stream.take(1),
    Stream.runForEach(() => endSignedOut),
    Effect.forkScoped,
  );

  const engine = MirrorEngine.of({
    status: daemon.status,
    failure: daemon.failure,
    sessions: daemon.sessions,
    fresh: daemon.fresh,
    create,
    recreate,
    terminate,
    pause: Effect.fn("MirrorEngine.pause")((session: string) =>
      Effect.asVoid(fromDaemon(daemon.pause(session))),
    ),
    resume: Effect.fn("MirrorEngine.resume")((session: string) =>
      Effect.asVoid(fromDaemon(daemon.resume(session))),
    ),
    gitStatus: (session) => follower.statusOf(session),
    refreshGit: Effect.fn("MirrorEngine.refreshGit")((session: string) =>
      follower.reconcileNow(session),
    ),
    copyHead: (session) => follower.copyHead(session),
    history: (localWorktreeId) => history.eventsFor(localWorktreeId),
    noteEvent: (localWorktreeId, kind, detail) =>
      history.note(localWorktreeId, kind, detail),
    forgetHistory: (localWorktreeId) => history.forget(localWorktreeId),
    moveHistory: (from, to) => history.move(from, to),
    leaveAccount: endAll.pipe(
      Effect.timeoutOrElse({
        duration: LEAVE_ACCOUNT_LIMIT,
        orElse: () => Effect.void,
      }),
      // Cleared after the sweep so snapshots during leaveAccount do not
      // re-trigger it.
      Effect.ensuring(Effect.sync(() => asked.clear())),
      Effect.withSpan("MirrorEngine.leaveAccount"),
    ),
  });

  const admit = (deviceId: string) =>
    Effect.gen(function* () {
      follower.onPeerAdmitted(deviceId);
      runFork(Effect.ignore(withEngine(ledger.settleMirrorBookkeeping)));
      const waiting = (yield* daemon.sessions).filter(
        (raw) =>
          raw.deviceId === deviceId &&
          !raw.paused &&
          LINK_LOST.has(raw.status) &&
          !ledger.isRecreating(raw.session),
      );
      yield* Effect.forEach(
        waiting,
        (raw) =>
          Effect.ignoreCause(daemon.resume(raw.session), {
            log: "Warn",
            message: "[mirror] a session didn't reconnect",
          }),
        { concurrency: "unbounded", discard: true },
      );
    });
  yield* reach.admissions.pipe(
    Stream.runForEach((deviceId) =>
      Effect.sync(() => runFork(admit(deviceId))),
    ),
    Effect.forkScoped,
  );

  yield* daemon.changes.pipe(
    Stream.runForEach(() =>
      Effect.sync(() => {
        ledger.changed();
        follower.sessionsChanged();
        runFork(
          Effect.ignore(
            Effect.all([
              observeHistory,
              reapOrphanedTransfers,
              withEngine(ledger.settleMirrorBookkeeping),
            ]),
          ),
        );
      }).pipe(
        Effect.catchDefect((defect) =>
          Effect.logWarning(
            `[mirror] a daemon change went unread: ${messageOf(defect)}`,
          ),
        ),
        Effect.andThen(endSignedOut),
      ),
    ),
    Effect.forkScoped,
  );

  // Paused sessions waiting on a moved original emit no snapshots, so trigger
  // bookkeeping on wt_moves.
  yield* (yield* (yield* StoreChanges.StoreChanges).subscribe).pipe(
    Stream.filter((tables) => tables.has("wt_moves")),
    Stream.runForEach(() =>
      Effect.sync(() =>
        runFork(Effect.ignore(withEngine(ledger.settleMirrorBookkeeping))),
      ),
    ),
    Effect.forkScoped,
  );

  return engine;
});

const unavailable = (cause: Cause.Cause<unknown>) => {
  const refused = new MirrorError({
    reason: `The mirror engine failed to start: ${errorMessageOf(Cause.squash(cause))}.`,
  });
  return MirrorEngine.of({
    status: Effect.succeed("unavailable"),
    failure: Effect.undefined,
    sessions: Effect.succeed([]),
    fresh: Effect.succeed(false),
    create: () => Effect.fail(refused),
    recreate: () => Effect.fail(refused),
    terminate: () => Effect.fail(refused),
    pause: () => Effect.fail(refused),
    resume: () => Effect.fail(refused),
    gitStatus: () => undefined,
    refreshGit: () => Effect.undefined,
    copyHead: () => undefined,
    history: () => [],
    noteEvent: () => {},
    forgetHistory: () => {},
    moveHistory: () => {},
    leaveAccount: Effect.void,
  });
};

export const layer = Layer.effect(
  MirrorEngine,
  make.pipe(
    Effect.catchCause((cause) =>
      Effect.logError("[boot] the mirror engine failed to start:", cause).pipe(
        Effect.as(unavailable(cause)),
      ),
    ),
  ),
);
