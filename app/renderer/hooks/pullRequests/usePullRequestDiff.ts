import { useQuery, skipToken } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

// Any new commit changes the diff, and PR data invalidation refetches it
// anyway.
export function usePullRequestDiff(
  projectId: string,
  number: number | undefined,
) {
  return useQuery({
    ...hostRead(
      useHostScope(),
      "githubCli",
      "pullRequestDiff",
      number === undefined ? skipToken : { projectId, number },
    ),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    meta: { errorTitle: "Couldn't load PR diff" },
  });
}
