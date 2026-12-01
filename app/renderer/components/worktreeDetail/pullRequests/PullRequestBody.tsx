import type {
  MergeMethod,
  PullRequestDetail,
  RepoMergeConfig,
  Worktree,
} from "@shigomori/contracts/schemas";
import { usePullRequestStack } from "@/hooks/pullRequests/usePullRequestStack";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { ClosedPullRequestBox } from "./ClosedPullRequestBox";
import { MergedPrimaryBranchBox } from "./MergedPrimaryBranchBox";
import { MergeBox } from "./MergeBox";
import { PullRequestBodyView } from "@shigomori/ui/views/worktreeDetail/pullRequests/PullRequestBodyView.tsx";

export function PullRequestBody({
  worktree,
  pr,
  repoConfig,
  lastMergeMethod,
}: {
  worktree: Worktree;
  pr: PullRequestDetail;
  repoConfig: RepoMergeConfig | null;
  lastMergeMethod: MergeMethod | undefined;
}) {
  const isOpen = pr.state === "OPEN";
  const stack = usePullRequestStack(worktree.projectId, worktree.branch);
  const { canCommand } = useCommandAccess();

  return (
    <PullRequestBodyView
      mergeBox={
        isOpen && (
          <MergeBox
            worktree={worktree}
            pr={pr}
            repoConfig={repoConfig}
            lastMergeMethod={lastMergeMethod}
            stack={stack}
          />
        )
      }
      closedBox={
        canCommand &&
        !isOpen &&
        !worktree.isPrimary && (
          <ClosedPullRequestBox worktree={worktree} stack={stack} />
        )
      }
      mergedPrimaryBox={
        canCommand &&
        pr.state === "MERGED" &&
        worktree.isPrimary && <MergedPrimaryBranchBox worktree={worktree} />
      }
    />
  );
}
