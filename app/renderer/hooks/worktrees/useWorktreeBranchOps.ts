import type { Worktree } from "@shigomori/contracts/schemas";
import { useBranchMutation } from "@/hooks/git/useBranches";

interface RenameBranchInput {
  projectId: string;
  worktreeId: string;
  newBranch: string;
}

export function useRenameBranch() {
  return useBranchMutation<RenameBranchInput, Worktree>(
    (api, input) => api.worktrees.renameBranch(input),
    // The inline rename input shows the error next to the field.
    { silentError: true },
  );
}

interface CheckoutBranchInput {
  projectId: string;
  worktreeId: string;
  branch: string;
  create?: boolean;
}

export function useCheckoutBranch() {
  return useBranchMutation<CheckoutBranchInput, Worktree>(
    (api, input) => api.worktrees.checkoutBranch(input),
    // A toast, not the combobox: picking a branch closes the dropdown, so an
    // error inside it would never be seen.
    { errorTitle: "Couldn't switch branches" },
  );
}

interface SwitchToPrimaryInput {
  projectId: string;
  worktreeId: string;
}

// One host-side operation on purpose: the switch unmounts the cleanup box,
// and React Query drops a `mutate()` callback once its component unmounts.
// The toast survives the unmount too.
export function useSwitchToPrimaryAndDeleteBranch() {
  return useBranchMutation<SwitchToPrimaryInput, Worktree>(
    (api, input) => api.worktrees.switchToPrimaryAndDeleteBranch(input),
    { errorTitle: "Couldn't clean up the merged branch" },
  );
}
