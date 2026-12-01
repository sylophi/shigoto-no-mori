import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { MIRROR_LABEL_REPLACES } from "@shigomori/contracts/modules/mirror";
import { ageOf, stamp } from "@shigomori/engine/keptAnswers";
import { worktreeIdFromPath } from "@shigomori/engine/worktreeLayout";
import * as Worktrees from "@shigomori/engine/Worktrees";
import type { MirrorEngine } from "../MirrorEngine";
import {
  type MirrorSessionRaw,
  mirrorSessions,
  ORIGINAL_GONE_DETAIL,
  pathVisible,
  rootExists,
  runningEngine,
} from "../registry";
import type { Ends } from "./ends";
import type { Marks } from "./marks";
import type { Moves } from "./moves";

const FOLDER_TAKEN_DETAIL =
  "This worktree moved, and another worktree took its old folder before the other device could be reached to re-open the mirror, so the mirror ended. The copy on the other device stays as a worktree.";

const PEER_LATE_DETAIL =
  "This worktree moved, and the other device wasn't reached within 2 minutes to re-open the mirror, so the mirror ended. The copy on the other device stays as a worktree.";

const MIRRORED_AGAIN_DETAIL =
  "This worktree moved, and it was mirrored again before the device its earlier mirror waited on could be reached to re-open that one, so that mirror ended. Its copy there stays as a worktree.";

// Max wait for a peer to reopen a moved mirror before ending it and keeping the
// copy.
const PEER_WAIT_MS = 2 * 60_000;

// Returns undefined on store read defect so the session is retried on the next
// sweep.
const recordedMove = (path: string) =>
  Effect.map(
    Effect.exit(
      Effect.flatMap(Worktrees.Worktrees, (worktrees) =>
        worktrees.movedTo(path),
      ),
    ),
    (read) => (Exit.isSuccess(read) ? Option.getOrNull(read.value) : undefined),
  );

export const makeSweep = ({
  marks,
  ends,
  moves,
}: {
  readonly marks: Marks;
  readonly ends: Ends;
  readonly moves: Moves;
}) =>
  Effect.sync(() => {
    const {
      pendingStops,
      endingSessions,
      rootLooks,
      waitingOnPeer,
      recreating,
      holdingRoots,
      worktreeIdNow,
    } = marks;

    const lookAt = Effect.fnUntraced(function* (
      daemon: MirrorEngine["Service"],
      raw: MirrorSessionRaw,
      {
        sessions,
        replaced,
        reopening,
      }: {
        readonly sessions: readonly MirrorSessionRaw[];
        readonly replaced: ReadonlySet<string>;
        readonly reopening: Set<string>;
      },
    ) {
      if (endingSessions.has(raw.session)) return;
      if (replaced.has(raw.session)) {
        if (!recreating.has(raw.session)) {
          yield* ends.endOnce(raw.session, daemon.terminate(raw.session));
        }
        return;
      }
      if (holdingRoots.has(worktreeIdNow(raw))) return;
      if (rootLooks.has(raw.session)) return;
      rootLooks.add(raw.session);
      const waiting = waitingOnPeer.get(raw.session);
      const end = (detail: string, worktreeId?: string) =>
        Effect.gen(function* () {
          const ended = yield* ends.endOnce(
            raw.session,
            ends.endMirrorKeepingCopy(daemon, raw, detail, worktreeId),
          );
          if (!ended) rootLooks.delete(raw.session);
        });
      if (yield* Effect.promise(() => rootExists(raw.localRoot))) {
        // If the moved worktree returned to its old path, cancel the wait and
        // leave it paused for resume.
        if (waiting !== undefined) {
          const movedBack = yield* recordedMove(waiting.path);
          if (movedBack === undefined) {
            rootLooks.delete(raw.session);
            return;
          }
          if (
            movedBack !== null &&
            worktreeIdFromPath(movedBack) === raw.localWorktreeId
          ) {
            waitingOnPeer.delete(raw.session);
            daemon.moveHistory(waiting.id, raw.localWorktreeId);
          }
        }
        // End if another worktree now occupies the old path. Keep waiting if
        // the volume is unmounted.
        const taken =
          waitingOnPeer.has(raw.session) &&
          (yield* Effect.promise(() => pathVisible(raw.localRoot)));
        if (taken) yield* end(FOLDER_TAKEN_DETAIL);
        else rootLooks.delete(raw.session);
        return;
      }
      const movedTo = yield* recordedMove(raw.localRoot);
      if (movedTo === undefined) {
        rootLooks.delete(raw.session);
        return;
      }
      if (
        movedTo !== null &&
        (yield* Effect.promise(() => rootExists(movedTo)))
      ) {
        const movedId = worktreeIdFromPath(movedTo);
        if (sessions.some((other) => other.localWorktreeId === movedId)) {
          yield* end(MIRRORED_AGAIN_DETAIL, movedId);
          return;
        }
        const now = yield* stamp;
        if (waiting !== undefined && ageOf(waiting.since, now) > PEER_WAIT_MS) {
          yield* end(PEER_LATE_DETAIL, movedId);
          return;
        }
        // Deduplicate re-opens per localRoot within a single sweep.
        if (reopening.has(raw.localRoot)) return;
        reopening.add(raw.localRoot);
        yield* moves.moveMirrorsOfWorktree(raw.localWorktreeId, {
          id: movedId,
          path: movedTo,
        });
        return;
      }
      // A local delete started mid-sweep now owns this session.
      if (holdingRoots.has(worktreeIdNow(raw))) {
        rootLooks.delete(raw.session);
        return;
      }
      yield* end(ORIGINAL_GONE_DETAIL);
    });

    const settleMirrorBookkeeping = Effect.gen(function* () {
      const daemon = yield* runningEngine;
      // Only off the running daemon's own snapshot: its ready comes before it.
      if (daemon === null || !(yield* daemon.fresh)) return;
      const ids = [...pendingStops];
      pendingStops.clear();
      yield* Effect.forEach(
        ids,
        (id) => ends.endSessionsOnWorktree(daemon, id),
        { concurrency: "unbounded", discard: true },
      );

      const sessions = yield* mirrorSessions(daemon);
      const reopening = new Set<string>();
      const live = new Set(sessions.map((raw) => raw.session));
      for (const id of rootLooks) if (!live.has(id)) rootLooks.delete(id);
      for (const id of waitingOnPeer.keys()) {
        if (!live.has(id)) waitingOnPeer.delete(id);
      }
      const replaced = new Set(
        sessions
          .map((raw) => raw.labels[MIRROR_LABEL_REPLACES])
          .filter((id): id is string => id !== undefined),
      );
      yield* Effect.forEach(
        sessions,
        (raw) => lookAt(daemon, raw, { sessions, replaced, reopening }),
        { concurrency: "unbounded", discard: true },
      );
    }).pipe(Effect.withSpan("MirrorLedger.settleMirrorBookkeeping"));

    return { settleMirrorBookkeeping };
  });
