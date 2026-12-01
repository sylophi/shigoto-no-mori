import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { useDeviceApi } from "@/hooks/remote/useDeviceApi";
import {
  forestRead,
  type HostForestScope,
} from "@/hooks/remote/hostForestScope";
import { hostKey } from "@/lib/queryKeys";

const DESCRIPTION_STALE_MS = 60 * 60_000;

// Fresh as long as the host keeps it (GithubCli's DESCRIPTION_TTL).
function repoDescriptionQueryOptions(
  projectId: string,
  scope: HostForestScope,
) {
  const { deviceId, api } = scope;
  return queryOptions<string | null>({
    queryKey: hostKey(deviceId, "githubCli", "repoDescription", { projectId }),
    queryFn:
      api === undefined
        ? skipToken
        : ({ signal }) =>
            forestRead(deviceId, () =>
              api.run(api.githubCli.repoDescription({ projectId }), { signal }),
            ),
    staleTime: DESCRIPTION_STALE_MS,
    gcTime: Infinity,
    meta: { silentError: true },
  });
}

// Not asked while `enabled` is false: a project missing on disk would read
// as having none, and keep that for the launch after it comes back.
export function useRepoDescription(
  projectId: string,
  deviceId: string | undefined,
  enabled: boolean,
): string | null | undefined {
  const { data } = useQuery({
    ...repoDescriptionQueryOptions(projectId, useDeviceApi(deviceId)),
    enabled,
  });
  return data;
}
