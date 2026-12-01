import * as Effect from "effect/Effect";
import { stamp } from "@shigomori/engine/keptAnswers";
import { PeerReach } from "@host/ipc/PeerReach";
import { clauseOf } from "@shigomori/engine/errorDocument";
import type { MirrorEngine } from "../MirrorEngine";
import {
  carriedLabels,
  engineOrNull,
  type MirrorSessionRaw,
  mirrorSessions,
} from "../registry";
import type { Ends } from "./ends";
import type { Marks } from "./marks";

type Moved = { readonly id: string; readonly path: string };

export const makeMoves = ({
  marks,
  ends,
}: {
  readonly marks: Marks;
  readonly ends: Ends;
}) =>
  Effect.gen(function* () {
    const reach = yield* PeerReach;

    const reopen = (
      daemon: MirrorEngine["Service"],
      raw: MirrorSessionRaw,
      moved: Moved,
    ) =>
      daemon
        .recreate(raw.session, {
          localRoot: moved.path,
          deviceId: raw.deviceId,
          projectId: raw.projectId,
          worktreeId: raw.worktreeId,
          remoteRoot: raw.remoteRoot,
          name: raw.name,
          localWorktreeId: moved.id,
          labels: carriedLabels(raw, {}),
          ignores: raw.ignores,
        })
        .pipe(
          Effect.tap(() =>
            Effect.sync(() =>
              daemon.noteEvent(moved.id, "resumed", "This worktree moved"),
            ),
          ),
          Effect.catch((error) =>
            Effect.gen(function* () {
              yield* ends.endOnce(raw.session, daemon.terminate(raw.session));
              daemon.noteEvent(
                moved.id,
                "stopped",
                `This worktree moved and the mirror could not re-open (${clauseOf(error)}). The copy on the other device stays as a worktree.`,
              );
            }),
          ),
        );

    const waitOnPeer = (
      daemon: MirrorEngine["Service"],
      raw: MirrorSessionRaw,
      moved: Moved,
    ) =>
      Effect.gen(function* () {
        marks.waitingOnPeer.set(raw.session, {
          ...moved,
          since: marks.waitingOnPeer.get(raw.session)?.since ?? (yield* stamp),
        });
        marks.rootLooks.delete(raw.session);
        if (!raw.paused) {
          yield* Effect.ignoreCause(daemon.pause(raw.session), {
            log: "Warn",
            message: "[mirror] a session waiting on its peer didn't pause",
          });
        }
      });

    const moveMirrorsOfWorktree = Effect.fn(
      "MirrorLedger.moveMirrorsOfWorktree",
    )(function* (oldId: string, moved: Moved) {
      const daemon = yield* engineOrNull;
      if (daemon === null) return;
      daemon.moveHistory(oldId, moved.id);
      for (const [session, waiting] of marks.waitingOnPeer) {
        if (waiting.id === oldId) {
          marks.waitingOnPeer.set(session, { ...waiting, id: moved.id });
        }
      }
      if ((yield* daemon.status) !== "running") return;
      const sessions = (yield* mirrorSessions(daemon)).filter(
        (raw) => raw.localWorktreeId === oldId,
      );
      yield* Effect.forEach(
        sessions,
        (raw) =>
          reach.admits(raw.deviceId)
            ? reopen(daemon, raw, moved)
            : waitOnPeer(daemon, raw, moved),
        { concurrency: "unbounded", discard: true },
      );
    });

    return { moveMirrorsOfWorktree };
  });

export type Moves = Effect.Success<ReturnType<typeof makeMoves>>;
