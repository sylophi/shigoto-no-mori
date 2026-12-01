// The trunk is the primary checkout's branch, which keeps a long-lived
// "main -> production" PR from reading as the bottom of every stack.
import {
  pullRequestStackFor,
  trunkOf,
  type PullRequestStack,
} from "@shigomori/contracts/pullRequestStack";
import { useProjectPullRequests } from "@/hooks/projects/useProjectPullRequests";
import { useWorktrees } from "@/hooks/worktrees/useWorktrees";

export function usePullRequestStack(
  projectId: string,
  branch: string,
): PullRequestStack | null {
  const { data: prs } = useProjectPullRequests(projectId);
  const { data: worktrees } = useWorktrees(projectId);
  return prs ? pullRequestStackFor(prs, branch, trunkOf(worktrees)) : null;
}
