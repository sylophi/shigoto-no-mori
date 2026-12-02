import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

// Matched to the host's own TTLs (GithubCli's MERGE_CONFIG_TTL and
// READINESS_TTL).
const SETTINGS_STALE_MS = 60 * 60_000;
const NOT_READY_STALE_MS = 30_000;

// Null (gh not ready, or not a GitHub repo) and a failed read both leave the
// UI allowing every method.
export function useRepoMergeConfig(projectId: string) {
  return useQuery({
    ...hostRead(useHostScope(), "githubCli", "repoMergeConfig", { projectId }),
    staleTime: (query) =>
      query.state.data === null ? NOT_READY_STALE_MS : SETTINGS_STALE_MS,
    meta: { silentError: true },
  });
}
