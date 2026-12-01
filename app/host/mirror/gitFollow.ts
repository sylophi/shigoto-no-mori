import {
  isEntityGoneError,
  isGitOperationInProgressError,
  isNoDirectConnectionError,
  isModuleOutdatedError,
  isPeerRefusal,
} from "@shigomori/contracts/errors";
import type { ExpectedHead } from "@shigomori/contracts/schemas";
import { messageOf } from "@shigomori/engine/errorDocument";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import { answerWithin } from "@shigomori/engine/liveness";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type * as Context from "effect/Context";
import type * as FileSystem from "effect/FileSystem";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as Scope from "effect/Scope";
import type * as Engine from "@host/lib/Engine";
import type * as Moves from "@host/lib/sync/Moves";
import { elapsedMillis } from "@shigomori/engine/elapsed";
import {
  isHaltedStatus,
  MIRROR_LABEL_REPLACES,
  type MirrorGitStatus,
} from "@shigomori/contracts/modules/mirror";
import { type PeerReach, peerMirrorFor } from "@host/ipc/PeerReach";
import { findProject } from "@host/lib/projects";
import { followDescription } from "@host/lib/sync/worktreeDescription";
import { MIRROR_LABEL_LOCAL_PROJECT, onMirrorBranch } from "./registry";
import {
  core,
  type FollowableSession,
  describeDivergence,
  MIRROR_NAMES,
  OFF_MIRROR_BRANCH,
  operationDetail,
  SAME_NAMES,
  sameState,
} from "./followPlan";
import { chooseDirection, pull, push } from "./followTransfer";
import type * as ScratchIndex from "./ScratchIndex";
import { resetStaleSizes } from "./checkout";
import {
  type GitState,
  type GitStateCore,
  readGitState,
  sameHead,
  watchIndexFile,
} from "./gitState";
import { log } from "@shared/log";

export type AgreedStore = {
  readonly load: Effect.Effect<Record<string, GitStateCore>>;
  readonly save: (entries: Record<string, GitStateCore>) => Effect.Effect<void>;
};

type FollowRecord = {
  session: FollowableSession;
  status: MirrorGitStatus;
  agreed: GitStateCore | null;
  running: Fiber.Fiber<void> | null;
  pending: boolean;
  waitingForFiles: boolean;
  cycles: number;
  sizesDue: boolean;
};

// Backstop only. Real changes arrive via watchers and peer pushes.
const DEFAULT_SWEEP_MS = 60_000;

// Rate-limits repeated copy-gone reports until the owner acts.
const COPY_GONE_EVERY_MS = 60_000;

// Bounds stop-check waits when a peer stalls inside its transport timeout.
const RECONCILE_NOW_LIMIT_MS = 10_000;

const namesOf = (session: FollowableSession) =>
  onMirrorBranch(session) ? MIRROR_NAMES : SAME_NAMES;

export type GitFollower = ReturnType<typeof makeFollower>;

export const makeGitFollower = (deps: {
  sessions: Effect.Effect<readonly FollowableSession[]>;
  fresh?: Effect.Effect<boolean>;
  switchedOff?: Effect.Effect<boolean>;
  agreedStore?: AgreedStore;
  onChange?: () => void;
  sweepMs?: number;
  log?: (message: string) => void;
  onCopyGone?: (session: FollowableSession) => void;
  followDescription?: boolean;
  // The git-dir watcher debounces refs and misses index-only changes.
  onLocalApplied?: (localProjectId: string) => void;
}) =>
  Effect.gen(function* () {
    const inbox = yield* Queue.unbounded<Effect.Effect<void>>();
    const scope = yield* Effect.scope;
    const context = yield* Effect.context<FollowServices>();
    const warn = deps.log ?? ((message: string) => log.warn(message));
    const stored =
      deps.agreedStore === undefined
        ? {}
        : yield* deps.agreedStore.load.pipe(
            Effect.catchCause((cause) =>
              Effect.sync(() => {
                warn(
                  `[mirror] git follow: agreed store unreadable: ${messageOf(Cause.squash(cause))}`,
                );
                return {};
              }),
            ),
          );
    const watches = yield* FiberMap.make<string>();
    const follower = makeFollower(
      deps,
      (work) => {
        Queue.offerUnsafe(inbox, work);
      },
      stored,
      watches,
    );
    yield* Effect.forkScoped(Effect.forever(Effect.flatten(Queue.take(inbox))));
    follower.attach(scope, context);
    yield* Effect.addFinalizer(() => Effect.sync(follower.detach));
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.andThen(
          follower.reconcileAll,
          Effect.sleep(deps.sweepMs ?? DEFAULT_SWEEP_MS),
        ),
      ),
    );
    return follower;
  });

const failureOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

type FollowServices =
  | Engine.Services
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | PeerReach
  | ScratchIndex.ScratchIndex
  | Moves.Moves;

const reconcileOf = (
  deps: Parameters<typeof makeGitFollower>[0],
  helpers: {
    setStatus: (record: FollowRecord, status: MirrorGitStatus) => void;
    setAgreed: (record: FollowRecord, agreed: GitStateCore) => void;
    filesSettled: (record: FollowRecord) => Effect.Effect<boolean>;
    copyGone: (session: FollowableSession) => Effect.Effect<void>;
    warn: (message: string) => void;
    descriptionFailed: Set<string>;
    fork: <R>(
      effect: Effect.Effect<void, never, R>,
    ) => Effect.Effect<void, never, R>;
  },
) =>
  Effect.fnUntraced(function* (record: FollowRecord) {
    const { setStatus, setAgreed, filesSettled, copyGone, warn } = helpers;
    const { session } = record;
    if (session.paused || (yield* deps.switchedOff ?? Effect.succeed(false))) {
      record.waitingForFiles = false;
      setStatus(record, { status: "off", detail: "paused" });
      return;
    }
    // A restarting daemon has stale file status, so wait for its first fresh
    // idle snapshot.
    if (!(yield* deps.fresh ?? Effect.succeed(true))) {
      record.waitingForFiles = true;
      return;
    }
    if (record.waitingForFiles && !(yield* filesSettled(record))) return;
    record.waitingForFiles = false;
    const localProjectId = session.labels[MIRROR_LABEL_LOCAL_PROJECT] ?? "";
    const localWorktreeId = session.localWorktreeId;
    const found = yield* Effect.result(findProject(localProjectId));
    if (Result.isFailure(found)) {
      setStatus(record, {
        status: "error",
        detail: messageOf(found.failure),
      });
      return;
    }
    const project = found.success;
    const localWorktree = { id: localWorktreeId, path: session.localRoot };
    const names = namesOf(session);
    yield* Effect.gen(function* () {
      const [localRead, peerRead] = yield* Effect.all(
        [
          Effect.exit(
            readGitState(project.path, localWorktree.path, localWorktree.id),
          ),
          Effect.exit(
            peerMirrorFor(session.deviceId).gitState({
              projectId: session.projectId,
              worktreeId: session.worktreeId,
            }),
          ),
        ],
        { concurrency: 2 },
      );
      // Gate on peerRead so an unreachable peer is not logged on every sweep.
      if (Exit.isSuccess(peerRead) && deps.followDescription === true) {
        yield* helpers.fork(
          followDescription(
            session.deviceId,
            { projectId: localProjectId, worktreeId: localWorktreeId },
            { projectId: session.projectId, worktreeId: session.worktreeId },
          ).pipe(
            Effect.tap((wrote) =>
              Effect.sync(() => {
                helpers.descriptionFailed.delete(session.session);
                if (wrote === "here") deps.onLocalApplied?.(localProjectId);
              }),
            ),
            Effect.catch((error) =>
              Effect.sync(() => {
                if (helpers.descriptionFailed.has(session.session)) return;
                helpers.descriptionFailed.add(session.session);
                warn(
                  `[mirror] following the title and description failed: ${messageOf(error)}`,
                );
              }),
            ),
          ),
        );
      }
      const peerFailure = failureOf(peerRead);
      if (peerFailure !== undefined && isEntityGoneError(peerFailure)) {
        yield* copyGone(session);
      }
      if (Exit.isFailure(localRead)) {
        const failure = Cause.squash(localRead.cause);
        if (!isGitOperationInProgressError(failure)) {
          return yield* Effect.fail(failure);
        }
        setStatus(record, {
          status: "blocked",
          detail: operationDetail(failure.operation, "here"),
        });
        return;
      }
      if (Exit.isFailure(peerRead)) {
        if (!isGitOperationInProgressError(peerFailure)) {
          return yield* Effect.fail(peerFailure);
        }
        setStatus(record, {
          status: "blocked",
          detail: operationDetail(peerFailure.operation, "there"),
        });
        return;
      }
      const local = localRead.value;
      const peerAsIs = peerRead.value;
      const peerHead = names.toLocal(peerAsIs.head);
      const headThere = names.toPeer(local.head);
      if (peerHead === null || headThere === null) {
        setStatus(record, { status: "blocked", detail: OFF_MIRROR_BRANCH });
        return;
      }
      const peer: GitState = { ...peerAsIs, head: peerHead };
      if (sameState(local, peer)) {
        setAgreed(record, core(peer));
        setStatus(record, { status: "synced", detail: "" });
        return;
      }

      const direction = yield* chooseDirection(
        project.path,
        record.agreed,
        local,
        peer,
      );
      if (direction === "diverged") {
        setStatus(record, {
          status: "diverged",
          detail: describeDivergence(local, peer),
        });
        return;
      }
      // Landing a new HEAD or tip before file sync finishes would show a
      // reverse diff on the other side, which a commit there would record as a
      // revert.
      const movesTip =
        local.tip !== peer.tip || !sameHead(local.head, peer.head);
      if (movesTip && !(yield* filesSettled(record))) return;
      setStatus(record, {
        status: "following",
        detail:
          direction === "pull"
            ? "from the other device"
            : "to the other device",
      });

      const round = { project, localWorktree, session, local, peer };
      const outcome =
        direction === "pull"
          ? yield* pull(round, peerAsIs.head, record.agreed?.tip ?? null)
          : yield* push(round, headThere, peerAsIs.head);
      if (outcome.kind === "applied") {
        setAgreed(record, direction === "pull" ? core(peer) : core(local));
        setStatus(record, { status: "synced", detail: "" });
        if (direction === "pull") deps.onLocalApplied?.(localProjectId);
        return;
      }
      if (outcome.kind === "moved") {
        record.pending = true;
        return;
      }
      setStatus(record, { status: "blocked", detail: outcome.reason });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const failure = Cause.squash(cause);
          // Peer refusals and disconnects are not git errors. onPeerAdmitted
          // re-triggers.
          if (
            isPeerRefusal(failure) ||
            isModuleOutdatedError(failure) ||
            isNoDirectConnectionError(failure)
          ) {
            setStatus(record, { status: "off", detail: "" });
            return;
          }
          const message = messageOf(failure);
          warn(`[mirror] git follow ${session.session}: ${message}`);
          setStatus(record, { status: "error", detail: message });
        }),
      ),
    );
  });

function makeFollower(
  deps: Parameters<typeof makeGitFollower>[0],
  post: (work: Effect.Effect<void>) => void,
  stored: Record<string, GitStateCore>,
  watches: FiberMap.FiberMap<string>,
) {
  const records = new Map<string, FollowRecord>();
  const copyGoneAt = new Map<string, number>();
  const descriptionFailed = new Set<string>();
  const warn = deps.log ?? ((message: string) => log.warn(message));
  let runIn: {
    scope: Scope.Scope;
    context: Context.Context<FollowServices>;
  } | null = null;
  function setStatus(record: FollowRecord, status: MirrorGitStatus): void {
    if (
      record.status.status === status.status &&
      record.status.detail === status.detail
    ) {
      return;
    }
    record.status = status;
    deps.onChange?.();
  }

  // Serialized through the inbox so saves land in mutation order.
  function persist(): void {
    const store = deps.agreedStore;
    if (store === undefined) return;
    post(
      store
        .save({ ...stored })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() =>
              warn(
                `[mirror] git follow: agreed store unwritable: ${messageOf(Cause.squash(cause))}`,
              ),
            ),
          ),
        ),
    );
  }

  function setAgreed(record: FollowRecord, agreed: GitStateCore): void {
    if (record.agreed !== null && sameState(record.agreed, agreed)) return;
    record.agreed = agreed;
    stored[record.session.session] = agreed;
    persist();
  }

  const copyGone = (session: FollowableSession) =>
    Effect.gen(function* () {
      if (deps.onCopyGone === undefined) return;
      const now = yield* elapsedMillis;
      const last = copyGoneAt.get(session.session);
      if (last !== undefined && now - last < COPY_GONE_EVERY_MS) return;
      copyGoneAt.set(session.session, now);
      deps.onCopyGone(session);
    });

  const fork = <R>(effect: Effect.Effect<void, never, R>) =>
    Effect.suspend(() =>
      runIn === null
        ? Effect.void
        : Effect.asVoid(Effect.forkIn(effect, runIn.scope)),
    );

  const filesSettled = (record: FollowRecord) =>
    Effect.map(deps.sessions, (sessions) => {
      const id = record.session.session;
      const status =
        sessions.find((s) => s.session === id)?.status ?? record.session.status;
      if (status === "watching") return true;
      record.waitingForFiles = true;
      setStatus(
        record,
        isHaltedStatus(status)
          ? {
              status: "blocked",
              detail: "file sync has halted. Git follows again once it runs",
            }
          : { status: "following", detail: "waiting for files to catch up" },
      );
      return false;
    });

  // The same git content can differ in byte size across devices (CRLF and LF),
  // leaving stale index sizes.
  const unchecked = (cause: Cause.Cause<unknown>) =>
    Effect.sync(() =>
      warn(
        `[mirror] the index sizes went unchecked: ${messageOf(Cause.squash(cause))}`,
      ),
    );
  const resetSizes = (session: FollowableSession) =>
    Effect.all(
      [
        Effect.catchCause(resetStaleSizes(session.localRoot), unchecked),
        Effect.catchCause(
          peerMirrorFor(session.deviceId).resetStaleSizes({
            projectId: session.projectId,
            worktreeId: session.worktreeId,
          }),
          unchecked,
        ),
      ],
      { concurrency: 2, discard: true },
    );

  const reconcile = reconcileOf(deps, {
    setStatus,
    setAgreed,
    filesSettled,
    copyGone,
    warn,
    descriptionFailed,
    fork,
  });

  const trigger = (record: FollowRecord): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (record.running !== null) {
        record.pending = true;
        return Effect.void;
      }
      if (runIn === null) return Effect.void;
      const loop = Effect.gen(function* () {
        do {
          record.pending = false;
          yield* reconcile(record);
          // Forked outside the loop so stop checks do not block on index
          // refreshes.
          if (record.sizesDue && record.status.status === "synced") {
            record.sizesDue = false;
            yield* fork(resetSizes(record.session));
          }
        } while (
          record.pending &&
          records.get(record.session.session) === record
        );
      }).pipe(
        Effect.provide(runIn.context),
        Effect.ensuring(
          Effect.sync(() => {
            record.running = null;
          }),
        ),
      );
      return Effect.map(Effect.forkIn(loop, runIn.scope), (fiber) => {
        record.running = fiber as Fiber.Fiber<void>;
      });
    });

  const triggerWhere = (matches: (session: FollowableSession) => boolean) =>
    Effect.forEach(
      [...records.values()].filter((record) => matches(record.session)),
      trigger,
      { discard: true },
    );

  // Dropped sessions keep stored[id] until forget(), so a re-open can transfer
  // it via rename().
  const syncSessions = Effect.gen(function* () {
    const current = new Map((yield* deps.sessions).map((s) => [s.session, s]));
    let changed = false;
    for (const id of records.keys()) {
      if (!current.has(id)) {
        yield* FiberMap.remove(watches, id);
        records.delete(id);
        copyGoneAt.delete(id);
        changed = true;
      }
    }
    for (const [id, session] of current) {
      const existing = records.get(id);
      if (existing !== undefined) {
        if (existing.session.paused !== session.paused) changed = true;
        existing.session = session;
        if (existing.waitingForFiles && session.status === "watching") {
          existing.waitingForFiles = false;
          yield* trigger(existing);
        }
        if (
          session.status === "watching" &&
          session.successfulCycles !== existing.cycles
        ) {
          existing.cycles = session.successfulCycles;
          existing.sizesDue = true;
          yield* trigger(existing);
        }
        continue;
      }
      changed = true;
      const record: FollowRecord = {
        session,
        status: { status: "off", detail: "" },
        agreed: stored[id] ?? inheritAgreement(id, session),
        running: null,
        pending: false,
        waitingForFiles: false,
        cycles: session.successfulCycles,
        sizesDue: true,
      };
      records.set(id, record);
      if (runIn !== null) {
        yield* FiberMap.run(
          watches,
          id,
          watchIndexFile(session.localRoot).pipe(
            Stream.runForEach(() => Effect.sync(() => post(trigger(record)))),
            Effect.ignore,
            Effect.provide(runIn.context),
          ),
        );
      }
    }
    if (changed) deps.onChange?.();
    return changed;
  });

  function inheritAgreement(
    id: string,
    session: FollowableSession,
  ): GitStateCore | null {
    const replaced = session.labels[MIRROR_LABEL_REPLACES];
    const inherited = replaced === undefined ? undefined : stored[replaced];
    if (inherited === undefined) return null;
    stored[id] = inherited;
    persist();
    return inherited;
  }

  const reconcileAll = Effect.andThen(
    syncSessions,
    Effect.suspend(() =>
      Effect.forEach(records.values(), trigger, { discard: true }),
    ),
  );

  return {
    attach(scope: Scope.Scope, context: Context.Context<FollowServices>): void {
      runIn = { scope, context };
    },
    detach(): void {
      runIn = null;
      records.clear();
    },
    reconcileAll,
    sessionsChanged(): void {
      post(
        Effect.flatMap(syncSessions, (changed) =>
          changed
            ? Effect.forEach(records.values(), trigger, { discard: true })
            : Effect.void,
        ),
      );
    },
    forget(session: string): void {
      if (session in stored) {
        delete stored[session];
        persist();
      }
    },
    rename(from: string, to: string): void {
      const agreed = stored[from];
      if (agreed === undefined) return;
      delete stored[from];
      stored[to] ??= agreed;
      persist();
      const record = records.get(to);
      if (record !== undefined && record.agreed === null)
        record.agreed = stored[to];
    },
    reconcileNow: (session: string) =>
      Effect.gen(function* () {
        yield* syncSessions;
        const record = records.get(session);
        if (record === undefined) return undefined;
        yield* trigger(record);
        const running = record.running;
        if (
          running !== null &&
          Option.isNone(
            yield* answerWithin(Fiber.await(running), RECONCILE_NOW_LIMIT_MS),
          )
        ) {
          return "timed-out" as const;
        }
        return records.get(session)?.status;
      }).pipe(Effect.orElseSucceed(() => undefined)),
    onLocalProjectChanged(projectId: string): void {
      post(
        Effect.andThen(
          syncSessions,
          triggerWhere(
            (s) => s.labels[MIRROR_LABEL_LOCAL_PROJECT] === projectId,
          ),
        ),
      );
    },
    onPeerProjectChanged(deviceId: string, projectId: string): void {
      post(
        triggerWhere(
          (s) => s.deviceId === deviceId && s.projectId === projectId,
        ),
      );
    },
    onPeerWorktreeChanged(
      deviceId: string,
      projectId: string,
      worktreeId: string,
    ): void {
      post(
        triggerWhere(
          (s) =>
            s.deviceId === deviceId &&
            s.projectId === projectId &&
            s.worktreeId === worktreeId,
        ),
      );
    },
    onPeerAdmitted(deviceId: string): void {
      post(triggerWhere((s) => s.deviceId === deviceId));
    },
    statusOf(session: string): MirrorGitStatus | undefined {
      return records.get(session)?.status;
    },
    copyHead(session: string): ExpectedHead | undefined {
      const record = records.get(session);
      if (record === undefined || record.agreed === null) return undefined;
      const head = namesOf(record.session).toPeer(record.agreed.head);
      return head?.kind === "branch"
        ? { branch: head.branch, tip: record.agreed.tip }
        : undefined;
    },
  };
}
