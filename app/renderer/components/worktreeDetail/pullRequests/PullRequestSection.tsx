import { useRepoMergeConfig } from "@/hooks/githubCli/useRepoMergeConfig";
import { useShigomoriConfig } from "@/hooks/config/useShigomoriConfig";
import { useProjectPullRequests } from "@/hooks/projects/useProjectPullRequests";
import { useWorktreePullRequest } from "@/hooks/worktrees/useWorktreePullRequest";
import type { Worktree } from "@shigomori/contracts/schemas";
import { usePullRequestStack } from "@/hooks/pullRequests/usePullRequestStack";
import { PullRequestBody } from "./PullRequestBody";
import { PullRequestIdentity } from "./PullRequestIdentity";
import { PullRequestSectionView } from "@shigomori/ui/views/worktreeDetail/pullRequests/PullRequestSectionView.tsx";
import { StackListView } from "@shigomori/ui/views/worktreeDetail/pullRequests/StackListView.tsx";

export function PullRequestSection({ worktree }: { worktree: Worktree }) {
  const enabled = !worktree.detached;
  const { data: pr, isPending } = useWorktreePullRequest(
    worktree.projectId,
    worktree.branch,
    { enabled },
  );
  // Fired alongside the PR query so the merge box's inputs are ready with it.
  const { data: repoConfig } = useRepoMergeConfig(worktree.projectId);
  const { data: shigomori } = useShigomoriConfig(worktree.projectId);
  const { data: projectPrs } = useProjectPullRequests(worktree.projectId);
  const stack = usePullRequestStack(worktree.projectId, worktree.branch);

  if (!enabled) return null;
  // While loading, hold the heading's place only when the project map knows
  // a PR, so a branch with none doesn't flash one. hasOwn, since a branch can
  // be named "constructor".
  const holdPlace =
    isPending &&
    projectPrs !== undefined &&
    Object.hasOwn(projectPrs, worktree.branch);
  if (!pr && !holdPlace) return null;
  return (
    <PullRequestSectionView
      identity={pr && <PullRequestIdentity worktree={worktree} pr={pr} />}
      stackList={stack && <StackListView worktree={worktree} stack={stack} />}
      body={
        pr && (
          <PullRequestBody
            worktree={worktree}
            pr={pr}
            repoConfig={repoConfig ?? null}
            lastMergeMethod={shigomori?.lastMergeMethod}
          />
        )
      }
    />
  );
}
