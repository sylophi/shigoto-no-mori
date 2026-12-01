import { CONFIRM_QUICK_MS, useConfirmTwice } from "@/hooks/ui/useConfirmTwice";
import { useBranches } from "@/hooks/git/useBranches";
import { useDefaultBranch } from "@/hooks/git/useDefaultBranch";
import { useSwitchToPrimaryAndDeleteBranch } from "@/hooks/worktrees/useWorktreeBranchOps";
import { localBranchOf } from "@shigomori/contracts/git/branches";
import { isRealBranch, type Worktree } from "@shigomori/contracts/schemas";
import { MergedPrimaryBranchBoxView } from "@shigomori/ui/views/worktreeDetail/pullRequests/MergedPrimaryBranchBoxView.tsx";

// Both halves run as one host-side operation: the switch unmounts this box,
// and React Query drops mutate() callbacks once their component is gone.
export function MergedPrimaryBranchBox({ worktree }: { worktree: Worktree }) {
  const { data: defaultBranch } = useDefaultBranch(worktree.projectId);
  const { data: branches } = useBranches(worktree.projectId);
  const cleanup = useSwitchToPrimaryAndDeleteBranch();
  const { armed, trigger } = useConfirmTwice(CONFIRM_QUICK_MS);

  if (!defaultBranch || !isRealBranch(worktree.branch)) return null;

  // The default branch can resolve to a remote-tracking ref (origin/main).
  const target = localBranchOf(defaultBranch, new Set(branches?.remote ?? []));
  if (target === worktree.branch) return null;

  const run = () => {
    cleanup.mutate({
      projectId: worktree.projectId,
      worktreeId: worktree.id,
    });
  };

  return (
    <MergedPrimaryBranchBoxView
      target={target}
      armed={armed}
      pending={cleanup.isPending}
      onClick={() => trigger(run)}
    />
  );
}
