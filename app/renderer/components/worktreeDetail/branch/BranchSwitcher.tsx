import type { BranchEntry } from "@shigomori/ui/views/shared/BranchComboboxView.tsx";
import { useBranches } from "@/hooks/git/useBranches";
import { useCheckoutBranch } from "@/hooks/worktrees/useWorktreeBranchOps";
import { useWorktrees } from "@/hooks/worktrees/useWorktrees";
import { localBranchOf } from "@shigomori/contracts/git/branches";
import { isRealBranch, type Worktree } from "@shigomori/contracts/schemas";
import { BranchSwitcherView } from "@shigomori/ui/views/worktreeDetail/branch/BranchSwitcherView.tsx";

export function BranchSwitcher({
  worktree,
  anchorRef,
  open,
  onOpenChange,
}: {
  worktree: Worktree;
  anchorRef: React.RefObject<HTMLElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data: branches, isLoading } = useBranches(worktree.projectId);
  const { data: peerWorktrees = [] } = useWorktrees(worktree.projectId);
  const checkout = useCheckoutBranch();

  // This worktree's own branch stays, so the popup can show it checked.
  const occupied = new Set<string>();
  for (const w of peerWorktrees) {
    if (w.id !== worktree.id && isRealBranch(w.branch)) occupied.add(w.branch);
  }
  // Picking a remote orphan creates a local tracking branch. checkoutBranch
  // takes the qualified ref, so the picked remote survives when several share a
  // name.
  const localSet = new Set(branches?.local ?? []);
  const remoteSet = new Set(branches?.remote ?? []);
  const taken = new Set([worktree.branch, ...localSet, ...remoteSet]);
  for (const name of remoteSet) taken.add(localBranchOf(name, remoteSet));
  const entries: BranchEntry[] = [];
  for (const name of branches?.local ?? []) {
    if (!occupied.has(name)) entries.push({ name, kind: "local" });
  }
  for (const name of branches?.remote ?? []) {
    if (!localSet.has(localBranchOf(name, remoteSet))) {
      entries.push({ name, kind: "remote" });
    }
  }
  return (
    <BranchSwitcherView
      branch={worktree.branch}
      entries={entries}
      taken={taken}
      fetching={isLoading}
      onPick={(branch, create) =>
        checkout.mutate({
          projectId: worktree.projectId,
          worktreeId: worktree.id,
          branch,
          create,
        })
      }
      anchorRef={anchorRef}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}
