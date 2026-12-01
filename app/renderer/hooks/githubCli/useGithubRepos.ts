import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

// Quiet when it fails: a repository can still be typed in.
export function useGithubRepos(enabled: boolean) {
  return useQuery({
    ...hostRead(useHostScope(), "githubCli", "repos"),
    enabled,
    staleTime: 5 * 60_000,
    meta: { silentError: true },
  });
}
