import { useState } from "react";
import {
  isCommandRefusedError,
  isWorktreeSettingUpError,
} from "@shigomori/contracts/errors";
import { notifyError } from "@/lib/toast";
import { useWorktreeSettingUp } from "@/hooks/worktrees/useWorktreeLifecycle";
import { useDeleteWorktree } from "@/hooks/worktrees/useWorktreeMutations";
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

// The page leaves as the worktree drops out of the host's list
// (`WorktreeDetail`), which a delete's answer doesn't have to outlive.
export function useWorktreeDelete(worktree: Worktree) {
  const deleteMutation = useDeleteWorktree();
  const deleteBlockedReason = useDeleteBlockedReason(worktree);
  const [stall, setStall] = useState<DeleteStall | null>(null);

  const runDelete = (opts: DeleteOpts = {}) => {
    setStall((now) => (now?.kind === "refused" ? now : null));
    deleteMutation.mutate(
      { projectId: worktree.projectId, worktreeId: worktree.id, ...opts },
      {
        onSuccess: (data) =>
          setStall(
            data.ok
              ? null
              : {
                  kind: "cleanupFailed",
                  error: data.cleanupError,
                  force: opts.force === true,
                },
          ),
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
    retryCleanup: () => runDelete({ force: cleanupForce }),
    skipCleanup: () => runDelete({ force: cleanupForce, skipCleanup: true }),
    dismiss: () => setStall(null),
  };
}
