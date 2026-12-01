import { useEffect, useRef } from "react";
import { refreshQueries } from "@/lib/askAgain";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import {
  matchesMapEntry,
  type PullRequestDetail,
} from "@shigomori/contracts/schemas";
import {
  isWorktreePullRequestKey,
  type QueryKeyRegistry,
} from "@/lib/queryKeys";
import { useHostScope } from "@/hooks/remote/useHostScope";
import {
  pullRequestMutationKey,
  useProjectPullRequests,
} from "@/hooks/projects/useProjectPullRequests";
import {
  mergeStateSettling,
  ownBranchPullRequest,
} from "@shigomori/ui/lib/pullRequest.ts";

// Some PRs sit at UNKNOWN until something else nudges GitHub, so the poll
// gives up.
const SETTLE_POLL_MS = 3_000;
const SETTLE_WINDOW_MS = 30_000;

export function invalidateWorktreePullRequests(
  qc: QueryClient,
  keys: QueryKeyRegistry,
  projectId: string,
) {
  refreshQueries(qc, {
    queryKey: keys.pullRequestsForProject(projectId),
    predicate: isWorktreePullRequestKey,
  });
}

// Also refreshes when the project's PR map disagrees with it, so a PR flipped
// on github.com reaches an open page.
export function useWorktreePullRequest(
  projectId: string,
  branch: string,
  options: { enabled?: boolean } = {},
) {
  const queryClient = useQueryClient();
  const { api, keys } = useHostScope();
  const settlingSince = useRef<number | null>(null);
  const page = useQuery<PullRequestDetail | null>({
    queryKey: keys.worktreePullRequest(projectId, branch),
    queryFn: async ({ signal }) =>
      ownBranchPullRequest(
        await api.run(
          api.githubCli.worktreePullRequest({ projectId, branch }),
          { signal },
        ),
      ),
    enabled: options.enabled ?? true,
    // The sweep's map doesn't carry the merge state, so poll briefly. Not
    // during a merge or draft toggle: its optimistic write reads as settling,
    // and a poll landing mid-mutation would put the old state back.
    refetchInterval: (query) => {
      const pr = query.state.data;
      if (!pr || !mergeStateSettling(pr)) {
        settlingSince.current = null;
        return false;
      }
      if (queryClient.isMutating({ mutationKey: pullRequestMutationKey(keys) }))
        return false;
      if (settlingSince.current === null) {
        settlingSince.current = performance.now();
      }
      return performance.now() - settlingSince.current < SETTLE_WINDOW_MS
        ? SETTLE_POLL_MS
        : false;
    },
    // gh failures here are stable (no repo, not authed, offline), so retries
    // only turn a fast error into a 7s wait.
    retry: false,
    meta: { silentError: true },
  });
  // The map holds only the newest open and closed PRs, so a missing entry
  // says nothing. A pending mutation's optimistic result can't match the map
  // yet, and the mutation refreshes the page itself.
  const entry = useProjectPullRequests(projectId).data?.[branch];
  useEffect(() => {
    const shown = queryClient.getQueryData<PullRequestDetail | null>(
      keys.worktreePullRequest(projectId, branch),
    );
    if (shown === undefined || (shown !== null && entry === undefined)) return;
    if (queryClient.isMutating({ mutationKey: pullRequestMutationKey(keys) }))
      return;
    if (!matchesMapEntry(shown, entry)) {
      refreshQueries(queryClient, {
        queryKey: keys.worktreePullRequest(projectId, branch),
        exact: true,
      });
    }
  }, [entry, queryClient, keys, projectId, branch]);
  return page;
}
