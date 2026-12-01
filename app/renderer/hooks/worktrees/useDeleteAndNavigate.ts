import { useState } from "react";
import {
  isCommandRefusedError,
  isWorktreeSettingUpError,
} from "@shigomori/contracts/errors";
import { inboxShowing } from "@/components/sidebar/inbox/inboxOrder";
import { notifyError } from "@/lib/toast";
import { useWorktreeSettingUp } from "@/hooks/worktrees/useWorktreeLifecycle";
import { useDeleteWorktree } from "@/hooks/worktrees/useWorktreeMutations";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import type { CleanupError, Worktree } from "@shigomori/contracts/schemas";

// The host refuses to race a delete with the create run.
export function useDeleteBlockedReason(worktree: Worktree): string | undefined {
  return useWorktreeSettingUp(worktree)
    ? "Can't delete while the worktree is being set up"
    : undefined;
}

interface DeleteOpts {
  force?: boolean;
  skipCleanup?: boolean;
}

// A failed cleanup keeps the run's force, since a dirty worktree is still
// dirty.
export type DeleteStall =
  | { kind: "refused"; message: string }
  | { kind: "cleanupFailed"; error: CleanupError; force: boolean };

export function useDeleteAndNavigate(
  worktree: Worktree,
  siblings: readonly Worktree[],
) {
  const nav = useWorktreeNav();
  const deleteMutation = useDeleteWorktree();
  const deleteBlockedReason = useDeleteBlockedReason(worktree);
  const [stall, setStall] = useState<DeleteStall | null>(null);

  const navigateToSibling = (widened?: readonly string[]) => {
    const gone = widened ?? [worktree.id];
    // The inbox has its own order and leaves the primary out.
    if (inboxShowing()) {
      nav.toFallback(gone, true);
      return;
    }
    // Prefer the sibling above so the user's eye stays in place.
    const index = siblings.findIndex((w) => w.id === worktree.id);
    const kept = (w: Worktree) => !gone.includes(w.id);
    const next =
      index >= 0
        ? (siblings.slice(0, index).findLast(kept) ??
          siblings.slice(index + 1).find(kept))
        : undefined;
    if (next) {
      nav.toWorktree(worktree.projectId, next.id, true);
    } else {
      nav.toFallback(gone, true);
    }
  };

  const runDelete = (opts: DeleteOpts = {}) => {
    setStall((now) => (now?.kind === "refused" ? now : null));
    deleteMutation.mutate(
      { projectId: worktree.projectId, worktreeId: worktree.id, ...opts },
      {
        onSuccess: (data) => {
          if (data.ok) {
            setStall(null);
            navigateToSibling();
          } else {
            setStall({
              kind: "cleanupFailed",
              error: data.cleanupError,
              force: opts.force === true,
            });
          }
        },
        onError: (error) => {
          // A peer's command refusal is toasted centrally, and forcing it, or
          // a worktree still setting up, would only be refused again.
          const settingUp = isWorktreeSettingUpError(error);
          if (settingUp) notifyError("Couldn't delete the worktree", error);
          setStall(
            settingUp || isCommandRefusedError(error)
              ? null
              : { kind: "refused", message: error.message },
          );
        },
      },
    );
  };

  const cleanupForce = stall?.kind === "cleanupFailed" && stall.force;

  return {
    deleteMutation,
    stall,
    runDelete,
    deleteBlockedReason,
    navigateAway: navigateToSibling,
    retryCleanup: () => runDelete({ force: cleanupForce }),
    skipCleanup: () => runDelete({ force: cleanupForce, skipCleanup: true }),
    dismiss: () => setStall(null),
  };
}
