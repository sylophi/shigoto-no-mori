import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";

// Quiet when it fails: a repository can still be typed in.
export function useGithubRepos(enabled: boolean) {
  const { api, keys } = useHostScope();
  return useQuery<readonly string[]>({
    queryKey: keys.githubRepos(),
    queryFn: ({ signal }) => api.run(api.githubCli.repos(), { signal }),
    enabled,
    staleTime: 5 * 60_000,
    meta: { silentError: true },
  });
}
