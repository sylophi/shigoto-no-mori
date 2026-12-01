import type { CommitSummary, Worktree } from "@shigomori/contracts/schemas";
import { useBranchHistory } from "@/hooks/git/useBranchCommits";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useWorktreeOperation } from "@/hooks/worktrees/useGitHistory";
import {
  commitRewriteAt,
  NO_REWRITE,
} from "@shigomori/ui/lib/commitRewrite.ts";
import type { CommitRewrite } from "@shigomori/ui/lib/commitRewrite.ts";

// Nothing while a merge, rebase or squash waits on the user: git would
// refuse, or worse, go along.
export function useCommitRewrites(
  worktree: Worktree,
  commits: readonly CommitSummary[],
): (index: number) => CommitRewrite {
  const { data: history } = useBranchHistory(worktree.projectId, worktree.id);
  const { data: operation } = useWorktreeOperation(worktree);
  const { canCommand } = useCommandAccess();
  const merges = new Map(history?.merges.map((m) => [m.hash, m.firstParent]));
  const below =
    commits === history?.commits && !history.more
      ? history.base?.hash
      : undefined;
  return (index) =>
    canCommand && operation?.operation == null
      ? commitRewriteAt(worktree, commits, index, merges, below)
      : NO_REWRITE;
}
