import { ArrowDown } from "lucide-react";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import {
  useMergePrimaryWorktree,
  useRunningSyncs,
  useSyncWithPrimaryWorktree,
} from "@/hooks/worktrees/useWorktreeSync";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { pluralize } from "@shigomori/contracts/words";
import { toast, UNDO_TOAST_MS } from "@/lib/toast";
import { isSyncConflictsError } from "@shigomori/contracts/errors";
import { baseRefOf, type Worktree } from "@shigomori/contracts/schemas";
import { SyncActionButtonView } from "@shigomori/ui/views/worktreeDetail/SyncActionButtonView.tsx";

// The caller has verified the worktree is eligible (non-primary, non-detached,
// behindPrimary > 0).
export function WorktreePrimarySyncPill({
  worktree,
  label,
  disabledReason,
}: {
  worktree: Worktree;
  label?: string;
  disabledReason?: string;
}) {
  const sync = useSyncWithPrimaryWorktree();
  const merge = useMergePrimaryWorktree();
  const { running, cancel } = useRunningSyncs(worktree);
  const nav = useWorktreeNav();
  const { canCommand } = useCommandAccess();
  if (!canCommand) return null;
  const branchName = baseRefOf(worktree) ?? "primary";
  const scope = { projectId: worktree.projectId, worktreeId: worktree.id };
  return (
    <SyncActionButtonView
      tone="sky"
      icon={ArrowDown}
      label={
        label ??
        `Sync ${pluralize(worktree.behindPrimary, "commit")} from ${branchName}`
      }
      tip={
        disabledReason ??
        `git fetch && git rebase ${branchName}, or a merge once commits here are pushed or a rebase conflicts`
      }
      // Waits for any other sync, so two git commands can't run at once.
      disabled={disabledReason !== undefined || running.length > 0}
      pending={
        running.includes("syncWithPrimary") || running.includes("mergePrimary")
      }
      onCancel={cancel}
      onClick={() =>
        sync.mutate(scope, {
          onError: (err) => {
            if (!isSyncConflictsError(err)) return;
            toast(`${branchName} conflicts with this branch`, {
              description: "Nothing changed.",
              duration: UNDO_TOAST_MS,
              action: {
                label: "Merge and resolve",
                onClick: () =>
                  merge.mutate(scope, {
                    onSuccess: ({ stopped }) => {
                      if (stopped)
                        nav.toDiff(scope.projectId, scope.worktreeId);
                    },
                  }),
              },
            });
          },
        })
      }
    />
  );
}
