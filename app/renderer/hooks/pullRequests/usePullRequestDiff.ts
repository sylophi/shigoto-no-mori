import { useQuery, skipToken } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";

// Any new commit changes the diff, and PR data invalidation refetches it
// anyway.
export function usePullRequestDiff(
  projectId: string,
  number: number | undefined,
) {
  const { api, keys } = useHostScope();
  return useQuery<string>({
    queryKey: keys.pullRequestDiff(projectId, number),
    queryFn:
      number !== undefined
        ? api.query(api.githubCli.pullRequestDiff({ projectId, number }))
        : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    meta: { errorTitle: "Couldn't load PR diff" },
  });
}
