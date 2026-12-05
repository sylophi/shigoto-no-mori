import { useNow } from "@shigomori/ui/hooks/useNow.ts";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import type { PullRequestDetail, Worktree } from "@shigomori/contracts/schemas";
import { PullRequestIdentityView } from "@shigomori/ui/views/worktreeDetail/pullRequests/PullRequestIdentityView.tsx";

export function PullRequestIdentity({
  worktree,
  pr,
}: {
  worktree: Worktree;
  pr: PullRequestDetail;
}) {
  const nav = useWorktreeNav();
  const now = useNow();
  return (
    <PullRequestIdentityView
      pr={pr}
      now={now}
      onOpenDiff={() => nav.toPrDiff(worktree.projectId, worktree.id)}
    />
  );
}
