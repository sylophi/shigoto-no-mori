import { WorktreeSyncPill } from "@/components/worktreeDetail/WorktreeSyncPill";
import { useWorktreeOperation } from "@/hooks/worktrees/useGitHistory";
import { BranchBarView } from "@shigomori/ui/views/diff/BranchBarView.tsx";
import {
  deriveRemoteSyncState,
  type Worktree,
} from "@shigomori/contracts/schemas";

// It stays up on a clean tree, since that is when a fresh commit waits to go
// out.
export function BranchBar({ worktree }: { worktree: Worktree }) {
  // Mid-rebase git holds HEAD detached, but the branch is still the one
  // replayed.
  const { data: operation } = useWorktreeOperation(worktree);
  const rebasing = worktree.detached ? (operation?.rebasing ?? null) : null;
  const detached = worktree.detached && rebasing === null;
  const branch = rebasing ?? worktree.branch;
  return (
    <BranchBarView
      branch={branch}
      detached={detached}
      rebasing={rebasing !== null}
      syncPill={
        deriveRemoteSyncState(worktree).kind === "synced" ? null : (
          <WorktreeSyncPill worktree={worktree} compact />
        )
      }
    />
  );
}
