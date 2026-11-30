// The branch's base where it is named (the Git section's history line,
// the Git page's base line): another pick sets it, the primary branch
// clears it.
import { BranchCombobox } from "@/components/shared/BranchCombobox";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useSetBase } from "@/hooks/worktrees/useWorktreeMutations";
import { useProjectPullRequests } from "@/hooks/projects/useProjectPullRequests";
import { baseRefOf, type Worktree } from "@shigomori/contracts/schemas";
import {
  isOwnPullRequest,
  mappedPullRequest,
} from "@shigomori/ui/lib/worktreeTitle.ts";
import { INLINE_BRANCH_PICKER } from "@shigomori/ui/views/shared/BranchComboboxView.tsx";

// Not while an open pull request says what the branch merges into, nor
// on a peer that takes no commands from here: the base is only named.
export function useCanSetBase(worktree: Worktree): boolean {
  const { canCommand } = useCommandAccess();
  const { data: prs } = useProjectPullRequests(worktree.projectId);
  const pr = mappedPullRequest(prs, worktree);
  return canCommand && !(isOwnPullRequest(worktree, pr) && pr.state === "OPEN");
}

export function BaseBranchPicker({
  worktree,
  base,
}: {
  worktree: Worktree;
  // The ref the branch's history is read against, until the row says.
  base: string;
}) {
  const setBase = useSetBase();
  // The row answers the set with the base it resolved to, so a pick
  // that changes nothing (the primary branch by another name) shows
  // what is in force.
  const shown = setBase.isPending
    ? (setBase.variables.base ?? base)
    : (baseRefOf(worktree) ?? base);
  return (
    <BranchCombobox
      projectId={worktree.projectId}
      value={shown}
      onChange={(next) => {
        if (next === "" || next === shown) return;
        setBase.mutate({
          projectId: worktree.projectId,
          worktreeId: worktree.id,
          base: next,
        });
      }}
      excludeBranches={[worktree.branch]}
      pinnedBranch={worktree.primaryRef}
      disabled={setBase.isPending}
      className={INLINE_BRANCH_PICKER}
    />
  );
}
