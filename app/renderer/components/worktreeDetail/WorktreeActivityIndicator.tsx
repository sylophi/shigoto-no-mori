import { only } from "@shigomori/contracts/util/only";
import { refreshQueries } from "@/lib/askAgain";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { worktreePullRequestKey } from "@/hooks/worktrees/useWorktreePullRequest";
import { hostKey } from "@/lib/queryKeys";
import { useDelayedFlag } from "@/hooks/ui/useDelayedFlag";
import { useProjectGitFetching } from "@/hooks/git/useProjectGitFetching";
import type { Worktree } from "@shigomori/contracts/schemas";
import { WorktreeActivityIndicatorView } from "@shigomori/ui/views/worktreeDetail/WorktreeActivityIndicatorView.tsx";

export function WorktreeActivityIndicator({
  worktree,
}: {
  worktree: Worktree;
}) {
  const queryClient = useQueryClient();
  const { api, deviceId, remote } = useHostScope();
  const label = useActivityLabel(worktree);
  const spinning = useDelayedFlag(label !== null);
  const tip = spinning ? label : null;
  const refresh = () => {
    // A peer's fetch is a mutating call it may refuse, and its lists follow its
    // own fetches, so there the click re-asks for the PR alone.
    if (!remote) {
      api
        .run(api.git.fetchProject({ projectId: worktree.projectId }))
        .catch(() => undefined);
    }
    if (!worktree.detached) {
      refreshQueries(queryClient, {
        queryKey: worktreePullRequestKey(
          deviceId,
          worktree.projectId,
          worktree.branch,
        ),
        exact: true,
      });
    }
  };
  return (
    <WorktreeActivityIndicatorView
      tip={tip}
      spinning={spinning}
      onRefresh={refresh}
    />
  );
}

function useActivityLabel(worktree: Worktree): string | null {
  const { deviceId } = useHostScope();
  const branchesFetching = useIsFetching({
    queryKey: hostKey(deviceId, "projects", "listBranches", {
      projectId: worktree.projectId,
    }),
  });
  const pullRequestFetching = useIsFetching({
    queryKey: worktreePullRequestKey(
      deviceId,
      worktree.projectId,
      worktree.branch,
    ),
    exact: true,
  });
  const gitFetching = useProjectGitFetching(worktree.projectId);

  const active: string[] = [];
  if (gitFetching) active.push("Fetching refs…");
  if (pullRequestFetching > 0) active.push("Refreshing the pull request…");
  if (branchesFetching > 0) active.push("Refreshing branches…");

  if (active.length === 0) return null;
  return only(active) ?? "Refreshing…";
}
