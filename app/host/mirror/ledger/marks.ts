import * as Effect from "effect/Effect";
import type { Stamp } from "@shigomori/engine/keptAnswers";
import type { MirrorSessionRaw } from "../registry";

// Ref-counted holds because concurrent operations like stack deletes can
// overlap on a worktree.
export const countedHolds = () => {
  const counts = new Map<string, number>();
  return {
    hold: (ids: readonly string[]): (() => void) => {
      for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
      return () => {
        for (const id of ids) {
          const left = (counts.get(id) ?? 1) - 1;
          if (left > 0) counts.set(id, left);
          else counts.delete(id);
        }
      };
    },
    has: (id: string): boolean => counts.has(id),
  };
};

export const makeMarks = () => {
  // Worktree ids stopped while the daemon was down, replayed on its next
  // snapshot.
  const pendingStops = new Set<string>();

  const endingSessions = new Set<string>();

  // Kept until the daemon drops the session so overlapping snapshots do not end
  // it twice.
  const rootLooks = new Set<string>();

  // Paused moved-original sessions waiting for their peer to accept a reopen.
  const waitingOnPeer = new Map<
    string,
    { id: string; path: string; since: Stamp }
  >();

  // Shields sessions being recreated from leftover sweeps, auto-resume, and
  // concurrent reopens.
  const recreating = countedHolds();

  // Suppresses missing-root sweeps while an in-app delete or move owns the
  // worktree.
  const holdingRoots = countedHolds();

  // Uses the post-move id for waiting sessions whose daemon labels still hold
  // the old one.
  const worktreeIdNow = (raw: MirrorSessionRaw): string =>
    waitingOnPeer.get(raw.session)?.id ?? raw.localWorktreeId;

  const whileEnding = <A, E, R>(session: string, run: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => endingSessions.add(session)),
      () => run,
      () => Effect.sync(() => endingSessions.delete(session)),
    );

  const whileRecreating = <A, E, R>(
    session: string,
    run: Effect.Effect<A, E, R>,
  ) =>
    Effect.acquireUseRelease(
      Effect.sync(() => recreating.hold([session])),
      () => run,
      (release) => Effect.sync(release),
    );

  return {
    pendingStops,
    endingSessions,
    rootLooks,
    waitingOnPeer,
    recreating,
    holdingRoots,
    worktreeIdNow,
    whileEnding,
    whileRecreating,
  };
};

export type Marks = ReturnType<typeof makeMarks>;
