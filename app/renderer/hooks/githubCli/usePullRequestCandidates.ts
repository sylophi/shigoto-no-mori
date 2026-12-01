import { useQuery } from "@tanstack/react-query";
import type { PullRequestCandidateList } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";

// The cached answer, an "unavailable" verdict included, is what the form
// reads while the mount refetch is in flight, so reopening it never flashes
// the wrong mode.
export function usePullRequestCandidates(projectId: string, enabled: boolean) {
  const { api, keys } = useHostScope();
  return useQuery<PullRequestCandidateList>({
    queryKey: keys.pullRequestCandidates(projectId),
    queryFn: ({ signal }) =>
      api.run(api.githubCli.pullRequestCandidates({ projectId }), { signal }),
    enabled,
    staleTime: 60_000,
    meta: { errorTitle: "Couldn't load pull requests" },
  });
}
