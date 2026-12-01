import { queryOptions, useQuery } from "@tanstack/react-query";
import type { RepoMergeConfig } from "@shigomori/contracts/schemas";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import type { QueryKeyRegistry } from "@/lib/queryKeys";

// Matched to the host's own TTLs (GithubCli's MERGE_CONFIG_TTL and
// READINESS_TTL).
const SETTINGS_STALE_MS = 60 * 60_000;
const NOT_READY_STALE_MS = 30_000;

// Null (gh not ready, or not a GitHub repo) and a failed read both leave the
// UI allowing every method.
function repoMergeConfigQueryOptions(
  api: HostApi,
  keys: QueryKeyRegistry,
  projectId: string,
) {
  return queryOptions<RepoMergeConfig | null>({
    queryKey: keys.repoMergeConfig(projectId),
    queryFn: ({ signal }) =>
      api.run(api.githubCli.repoMergeConfig({ projectId }), { signal }),
    staleTime: (query) =>
      query.state.data === null ? NOT_READY_STALE_MS : SETTINGS_STALE_MS,
    meta: { silentError: true },
  });
}

export function useRepoMergeConfig(projectId: string) {
  const { api, keys } = useHostScope();
  return useQuery(repoMergeConfigQueryOptions(api, keys, projectId));
}
