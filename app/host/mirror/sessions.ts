import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  MIRROR_COPY_STAYED,
  mirrorFilesSettled,
  type MirrorStartFromPayload,
  type MirrorStartToPayload,
  MirrorStartToResultSchema,
  mirrorStopBlocker,
  mirrorStopRefusal,
  summarizeIgnores,
} from "@shigomori/contracts/modules/mirror";
import {
  type MirrorIgnoreMode,
  SyncPullProgressSchema,
  syncContract,
} from "@shigomori/contracts/modules/sync";
import { isWindowsPath } from "@shigomori/contracts/projectPaths";
import type { HandlerContext } from "@shared/ipc/transport";
import { PeerReach, peerMirrorFor } from "@host/ipc/PeerReach";
import * as DeviceId from "@host/lib/config/DeviceId";
import { findWorktreePath } from "@host/lib/projects";
import * as Moves from "@host/lib/sync/Moves";
import { counted, rollBackSent, sendWorktree } from "@host/lib/sync/move";
import { readOriginal } from "./checkout";
import { transferFilesOnce } from "./oneShot";
import {
  annotateMirrorSession,
  mirrorStartRefusal,
  reopenInput,
  startLabels,
} from "./plan";
import {
  findSession,
  type MirrorSessionRaw,
  mirrorSessions,
  ORIGINAL_GONE_DETAIL,
  requireRunningEngine,
  rootExists,
  STOPPED_WAITING_DETAIL,
} from "./registry";
import { MirrorEngine, MirrorError } from "./MirrorEngine";
import { MirrorLedger } from "./MirrorLedger";
import type { CopyExpects } from "./ledger/ends";
import { ownMirrorHereBlocker } from "./MirrorGateway";

const decodePullProgress = Schema.decodeUnknownOption(SyncPullProgressSchema);
const decodeMirrorStartToResult = Schema.decodeUnknownSync(
  MirrorStartToResultSchema,
);

type Daemon = MirrorEngine["Service"];

class MirrorStartRefusedError extends Schema.TaggedError<MirrorStartRefusedError>()(
  "MirrorStartRefusedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export const startMirrorTo = (
  input: MirrorStartToPayload,
  ctx: HandlerContext,
) =>
  Effect.gen(function* () {
    const daemon = yield* requireRunningEngine;
    const ledger = yield* MirrorLedger;
    const refusal = mirrorStartRefusal(input.worktreeId, {
      sessions: yield* mirrorSessions(daemon),
      servedWorktreeIds: ledger
        .listServing()
        .map((stream) => stream.worktreeId),
    });
    if (refusal !== null) {
      return yield* new MirrorStartRefusedError({ reason: refusal });
    }
    const { ignoreMode, ignores, ...sendInput } = input;
    const moves = yield* Moves.Moves;
    const noteCopy = (worktreeId: string) =>
      ledger.noteStarting({
        localWorktreeId: input.worktreeId,
        deviceId: input.targetDeviceId,
        worktreeId,
      });
    return yield* moves.run(
      ctx,
      input.worktreeId,
      Effect.gen(function* () {
        const original = yield* readOriginal(yield* findWorktreePath(input));
        const { source, result: sent } = yield* sendWorktree(sendInput, ctx, {
          mirror: original.checkout,
          onCopy: noteCopy,
        });
        const copy = sent.worktree;
        noteCopy(copy.id);
        const session = yield* Effect.gen(function* () {
          // Carry-over and setup on the copy may write peer-specific files.
          // Sync them one-way from the original first so the two-way session
          // starts without conflicts.
          const replica = yield* transferFilesOnce(
            {
              localRoot: source.path,
              localWorktreeId: source.id,
              sourceDeviceId: input.targetDeviceId,
              sourceProjectId: copy.projectId,
              sourceWorktreeId: copy.id,
              remoteRoot: copy.path,
              name: source.branch,
              ignores,
              direction: "replica",
            },
            () => {},
          );
          if (!replica.crossed) {
            return yield* new MirrorError({
              reason: `The files could not be brought in step: ${replica.error ?? "unknown error"}`,
            });
          }
          yield* peerMirrorFor(input.targetDeviceId)
            .resetStaleSizes({ projectId: copy.projectId, worktreeId: copy.id })
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning(
                  "[mirror] could not clear the copy's stale index sizes:",
                  cause,
                ),
              ),
            );
          return yield* Effect.acquireRelease(
            Effect.uninterruptible(
              daemon.create({
                localRoot: source.path,
                deviceId: input.targetDeviceId,
                projectId: copy.projectId,
                worktreeId: copy.id,
                remoteRoot: copy.path,
                name: source.branch,
                localWorktreeId: source.id,
                labels: startLabels(source, ignoreMode),
                ignores,
              }),
            ),
            (made, exit) =>
              Exit.hasInterrupts(exit)
                ? Effect.ignore(daemon.terminate(made))
                : Effect.void,
          );
        }).pipe(
          Effect.scoped,
          Effect.onError(() => rollBackSent(input.targetDeviceId, copy)),
        );
        daemon.noteEvent(
          source.id,
          "started",
          summarizeIgnores(ignoreMode, ignores),
        );
        return {
          ...sent,
          session,
          // Only non-Windows shells execute scripts by their #! line.
          crlfScripts: original.crlfScripts && !isWindowsPath(copy.path),
        };
      }).pipe(
        Effect.onError(() =>
          Effect.sync(() => ledger.forgetStarting(input.worktreeId)),
        ),
        // Keeps quit busy-prompts active across the whole start, not just
        // sendWorktree.
        (start) =>
          counted(
            start,
            { projectId: input.projectId, worktreeId: input.worktreeId },
            "send",
          ),
      ),
    );
  });

export const startMirrorFrom = (
  input: MirrorStartFromPayload,
  ctx: HandlerContext,
) => {
  const {
    sourceDeviceId,
    sourceProjectId: projectId,
    sourceWorktreeId: worktreeId,
    ...rule
  } = input;
  const ask = Effect.acquireUseRelease(
    Effect.map(PeerReach, (reach) => {
      const notify = ctx.notifier(syncContract, "pullProgress");
      return reach.onPush(
        syncContract,
        "pullProgress",
        sourceDeviceId,
        (frame) => {
          const parsed = decodePullProgress(frame);
          if (
            Option.isSome(parsed) &&
            parsed.value.sourceWorktreeId === worktreeId
          ) {
            notify(parsed.value);
          }
        },
      );
    }),
    // Register under the source worktreeId so cancelMove and client disconnect
    // cancel the peer's start.
    () =>
      Effect.flatMap(Moves.Moves, (moves) =>
        moves.run(
          ctx,
          worktreeId,
          Effect.gen(function* () {
            const started = yield* peerMirrorFor(sourceDeviceId).startTo({
              targetDeviceId: yield* DeviceId.current,
              projectId,
              worktreeId,
              ...rule,
            });
            return decodeMirrorStartToResult(started);
          }),
        ),
      ),
    (stopRelay) => Effect.sync(stopRelay),
  );
  return Effect.gen(function* () {
    const blocker = yield* ownMirrorHereBlocker;
    if (blocker !== undefined) {
      return yield* new MirrorStartRefusedError({ reason: blocker });
    }
    return yield* ask;
  });
};

export const stopMirror = (session: string, force: boolean) =>
  Effect.gen(function* () {
    const daemon = yield* MirrorEngine;
    const ledger = yield* MirrorLedger;
    const raw = yield* findSession(daemon, session);
    if (raw === undefined) {
      return yield* new MirrorError({
        reason: "That mirror is no longer running.",
      });
    }
    if (!(yield* Effect.promise(() => rootExists(raw.localRoot)))) {
      // Never delete the copy when the original is gone, as it is the only
      // remaining one.
      yield* ledger.endMirrorKeepingCopy(
        daemon,
        raw,
        ledger.isWaitingOnPeer(session)
          ? STOPPED_WAITING_DETAIL
          : ORIGINAL_GONE_DETAIL,
      );
      return { removedCopy: false };
    }
    // Re-read git state live before deleting the copy so a recent commit on it
    // is not lost.
    if (!force) {
      const git = yield* daemon.refreshGit(session);
      const live = (yield* findSession(daemon, session)) ?? raw;
      const blocker = mirrorStopBlocker({ ...live, git });
      if (blocker !== undefined) {
        if (yield* ledger.endMirrorIfCopyGone(raw)) {
          return { removedCopy: true };
        }
        return yield* new MirrorError({ reason: mirrorStopRefusal(blocker) });
      }
    }
    yield* ledger.whileStopping(
      session,
      {
        ...annotateMirrorSession(raw, daemon.gitStatus(session)),
        stopping: true,
      },
      stopAndRemoveCopy(
        daemon,
        ledger,
        raw,
        force ? { mirrorCopy: true } : { expectHead: daemon.copyHead(session) },
      ),
    );
    return { removedCopy: true };
  });

const stopAndRemoveCopy = Effect.fnUntraced(function* (
  daemon: Daemon,
  ledger: MirrorLedger["Service"],
  raw: MirrorSessionRaw,
  expects: CopyExpects,
) {
  const stayed = yield* ledger.endThenDeleteCopy(daemon, raw, expects);
  daemon.noteEvent(
    raw.localWorktreeId,
    "stopped",
    stayed === undefined ? "" : "Copy on the other device kept",
  );
  if (stayed !== undefined) {
    return yield* new MirrorError({
      reason: `${MIRROR_COPY_STAYED} on the other device stayed: ${stayed}. Delete it from its page.`,
    });
  }
});

// Resuming against an offline peer fails on connect after already unpausing
// the session. Treat that as a successful resume so it keeps reconnecting.
export const pauseOrResume = (session: string, verb: "pause" | "resume") =>
  Effect.gen(function* () {
    const daemon = yield* MirrorEngine;
    yield* daemon[verb](session).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          const after = yield* findSession(daemon, session);
          if (verb !== "resume" || after === undefined || after.paused) {
            return yield* error;
          }
        }),
      ),
    );
    daemon.noteEvent(
      (yield* findSession(daemon, session))?.localWorktreeId ?? "",
      verb === "pause" ? "paused" : "resumed",
      "",
    );
  });

// Recreates the session because live ignores cannot change. Requires a settled
// pair because the new session has no history and would resurrect one-sided
// deletions.
export const reopenMirror = (
  session: string,
  ignoreMode: MirrorIgnoreMode,
  ignores: readonly string[],
) =>
  Effect.gen(function* () {
    const daemon = yield* MirrorEngine;
    const ledger = yield* MirrorLedger;
    const raw = yield* findSession(daemon, session);
    if (raw === undefined) {
      return yield* new MirrorError({
        reason: "That mirror is no longer running.",
      });
    }
    if (!mirrorFilesSettled(raw)) {
      return yield* new MirrorError({
        reason:
          "What the mirror leaves out can change once it is running and in step. Resume it, or wait for it to catch up.",
      });
    }
    if (ledger.isRecreating(session)) {
      return yield* new MirrorError({
        reason: "This mirror is already re-opening. Try again in a moment.",
      });
    }
    const next = yield* daemon.recreate(
      session,
      reopenInput(raw, ignoreMode, ignores),
    );
    daemon.noteEvent(
      raw.localWorktreeId,
      "ignores-changed",
      summarizeIgnores(ignoreMode, ignores),
    );
    return { session: next };
  });
