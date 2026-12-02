import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

// The cached answer, an "unavailable" verdict included, is what the form
// reads while the mount refetch is in flight, so reopening it never flashes
// the wrong mode.
export function usePullRequestCandidates(projectId: string, enabled: boolean) {
  return useQuery({
    ...hostRead(useHostScope(), "githubCli", "pullRequestCandidates", {
      projectId,
    }),
    enabled,
    staleTime: 60_000,
    meta: { errorTitle: "Couldn't load pull requests" },
  });
}
