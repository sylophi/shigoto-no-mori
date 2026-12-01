import * as Effect from "effect/Effect";
import type { DeleteWorktreePayloadSchema } from "@shigomori/contracts/schemas";
import { messageOf } from "@shigomori/engine/errorDocument";
import { PeerReach, peerWorktree, peerWorktreesFor } from "@host/ipc/PeerReach";
import { log } from "@shared/log";
import type { MirrorEngine } from "../MirrorEngine";
import { isTransferSession, type MirrorSessionRaw } from "../registry";
import type { Marks } from "./marks";

type Daemon = MirrorEngine["Service"];

export type CopyExpects = Pick<
  typeof DeleteWorktreePayloadSchema.Type,
  "expect" | "expectHead" | "mirrorCopy"
>;

export type Copy = Pick<
  MirrorSessionRaw,
  "deviceId" | "projectId" | "worktreeId"
>;

const COPY_PROBE_MS = 5_000;

// Caller captures worktreeIdNow before terminate because the snapshot dropping
// the session can race ahead.
const noteEnded = (
  daemon: Daemon,
  raw: MirrorSessionRaw,
  detail: string,
  worktreeId: string,
) => {
  if (worktreeId === "") return;
  daemon.moveHistory(raw.localWorktreeId, worktreeId);
  daemon.noteEvent(worktreeId, "stopped", detail);
};

export const makeEnds = ({ marks }: { readonly marks: Marks }) =>
  Effect.gen(function* () {
    const reach = yield* PeerReach;

    // Terminate before deleting the copy so its removal push does not race the
    // stop. Forced because copies hold mirrored uncommitted state by design.
    const endThenDeleteCopy = Effect.fn("MirrorLedger.endThenDeleteCopy")(
      function* (
        daemon: Daemon,
        raw: MirrorSessionRaw,
        expects: CopyExpects = {},
      ) {
        yield* daemon.terminate(raw.session);
        return yield* peerWorktreesFor(raw.deviceId)
          .delete({
            projectId: raw.projectId,
            worktreeId: raw.worktreeId,
            force: true,
            oneSide: true,
            ...expects,
          })
          .pipe(
            Effect.map((removed) =>
              removed.ok
                ? undefined
                : `its ${removed.cleanupError.phase} step failed`,
            ),
            Effect.catch((error) =>
              Effect.map(copyIsGone(raw), (gone) =>
                gone ? undefined : messageOf(error),
              ),
            ),
            Effect.provideService(PeerReach, reach),
          );
      },
    );

    const copyIsGone = (raw: Copy) =>
      peerWorktree(raw.deviceId, raw.projectId, raw.worktreeId).pipe(
        Effect.map((copy) => copy === undefined),
        Effect.timeoutOrElse({
          duration: COPY_PROBE_MS,
          orElse: () => Effect.succeed(false),
        }),
        Effect.orElseSucceed(() => false),
        Effect.provideService(PeerReach, reach),
      );

    const endMirrorKeepingCopy = (
      daemon: Daemon,
      raw: MirrorSessionRaw,
      detail: string,
      worktreeId = marks.worktreeIdNow(raw),
    ) =>
      Effect.gen(function* () {
        yield* daemon.terminate(raw.session);
        noteEnded(daemon, raw, detail, worktreeId);
      });

    const endOnce = <E, R>(
      session: string,
      end: Effect.Effect<unknown, E, R>,
    ) =>
      marks.whileEnding(
        session,
        end.pipe(
          Effect.as(true),
          Effect.catch((error) =>
            Effect.sync(() => {
              log.warn(`[mirror] could not end a session: ${messageOf(error)}`);
              return false;
            }),
          ),
        ),
      );

    const endSessions = (
      daemon: Daemon,
      doomed: readonly MirrorSessionRaw[],
      what: string,
      detail: string,
    ) =>
      Effect.forEach(
        doomed,
        (raw) => {
          const worktreeId = marks.worktreeIdNow(raw);
          return daemon.terminate(raw.session).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                if (!isTransferSession(raw)) {
                  noteEnded(daemon, raw, detail, worktreeId);
                }
              }),
            ),
            Effect.catch((error) =>
              Effect.sync(() =>
                log.warn(`[mirror] could not end ${what}: ${messageOf(error)}`),
              ),
            ),
          );
        },
        { concurrency: "unbounded", discard: true },
      );

    const endSessionsOnWorktree = (daemon: Daemon, localWorktreeId: string) =>
      Effect.flatMap(daemon.sessions, (sessions) =>
        Effect.forEach(
          sessions.filter(
            (raw) => marks.worktreeIdNow(raw) === localWorktreeId,
          ),
          (raw) =>
            daemon.terminate(raw.session).pipe(
              // Clear history under the pre-move id too so a new worktree at
              // the old path does not inherit it.
              Effect.tap(() =>
                Effect.sync(() => {
                  const labelled = raw.localWorktreeId;
                  if (labelled !== localWorktreeId) {
                    daemon.forgetHistory(labelled);
                  }
                }),
              ),
              Effect.catch((error) =>
                Effect.sync(() =>
                  log.warn(
                    `[mirror] could not stop the mirror of a worktree being deleted: ${messageOf(error)}`,
                  ),
                ),
              ),
            ),
          { concurrency: "unbounded", discard: true },
        ),
      );

    return {
      endThenDeleteCopy,
      copyIsGone,
      endMirrorKeepingCopy,
      endOnce,
      endSessions,
      endSessionsOnWorktree,
    };
  });

export type Ends = Effect.Success<ReturnType<typeof makeEnds>>;
