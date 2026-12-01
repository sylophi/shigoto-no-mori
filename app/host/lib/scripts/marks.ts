import { WorktreeSettingUpError } from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";
import { WorktreeBusyError } from "./documents";

export type MarkKind = "remove" | "move";

export const makeMarks = Effect.sync(() => {
  // Ref-counted: overlapping deleters (a delete racing a nuke) can mark the
  // same worktree, and the mark holds until the last one finishes.
  const deletes = new Map<string, Record<MarkKind, number>>();
  const creates = new Set<string>();
  const projectRemovals = new Set<string>();
  let quitting = false;

  const markDelete = (worktreeId: string, kind: MarkKind) => {
    const counts = deletes.get(worktreeId) ?? { remove: 0, move: 0 };
    counts[kind] += 1;
    deletes.set(worktreeId, counts);
  };
  const clearDelete = (worktreeId: string, kind: MarkKind) => {
    const counts = deletes.get(worktreeId);
    if (counts === undefined || counts[kind] === 0) return;
    counts[kind] -= 1;
    if (counts.remove + counts.move === 0) deletes.delete(worktreeId);
  };
  const kindOf = (worktreeId: string): MarkKind | undefined => {
    const counts = deletes.get(worktreeId);
    if (counts === undefined) return undefined;
    return counts.remove > 0 ? "remove" : "move";
  };
  const counted = (kind: MarkKind) =>
    [...deletes.keys()].filter((id) => kindOf(id) === kind).length;

  // A create run in progress counts too: removing or moving the folder would
  // pull the checkout out from under it.
  const assertMutable = Effect.fn("Scripts.assertWorktreeMutable")(function* (
    worktreeId: string,
    busyMessage: string,
  ) {
    if (deletes.has(worktreeId)) {
      return yield* new WorktreeBusyError({ reason: busyMessage });
    }
    if (creates.has(worktreeId)) return yield* new WorktreeSettingUpError();
  });

  const deleting = Effect.fn("Scripts.deleting")(function* (
    worktreeIds: readonly string[],
    kind: MarkKind,
  ) {
    yield* Effect.acquireRelease(
      Effect.sync(() => worktreeIds.forEach((id) => markDelete(id, kind))),
      () =>
        Effect.sync(() => worktreeIds.forEach((id) => clearDelete(id, kind))),
    );
  });

  // projects.remove doesn't know its worktree ids without a git call.
  const removingProject = Effect.fn("Scripts.removingProject")(function* <
    A,
    E,
    R,
  >(projectId: string, effect: Effect.Effect<A, E, R>) {
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => projectRemovals.add(projectId)),
      () => effect,
      () => Effect.sync(() => projectRemovals.delete(projectId)),
    );
  });

  // The delete stops its scripts once, so a run started after would keep a dev
  // server running in a folder being removed. Mid-create it would run before
  // its setup finished.
  const refusal = (worktreeId: string, projectId: string): string | null =>
    quitting
      ? "App is shutting down; refusing to start a new script."
      : kindOf(worktreeId) === "remove"
        ? "This worktree is being deleted."
        : kindOf(worktreeId) === "move"
          ? "This worktree is being moved."
          : projectRemovals.has(projectId)
            ? "This project is being removed."
            : creates.has(worktreeId)
              ? "This worktree is still being set up."
              : null;

  return {
    assertMutable,
    deleting,
    removingProject,
    refusal,
    markCreate: (worktreeId: string) => void creates.add(worktreeId),
    clearCreate: (worktreeId: string) => void creates.delete(worktreeId),
    refuseNew: Effect.sync(() => {
      quitting = true;
    }),
    deleteIds: (): ReadonlySet<string> => new Set(deletes.keys()),
    removals: () => counted("remove") + projectRemovals.size,
    moves: () => counted("move"),
    underRemoval: (ids: {
      readonly projectId?: string;
      readonly worktreeId?: string;
    }) =>
      (ids.worktreeId !== undefined && deletes.has(ids.worktreeId)) ||
      (ids.projectId !== undefined && projectRemovals.has(ids.projectId)),
  };
});

export type Marks = Effect.Success<typeof makeMarks>;
