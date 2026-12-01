import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import type { ProjectIcon } from "@shigomori/contracts/schemas";
import { useDeviceApi } from "@/hooks/remote/useDeviceApi";
import {
  forestRead,
  type HostForestScope,
} from "@/hooks/remote/hostForestScope";
import { hostKey } from "@/lib/queryKeys";

// Disabled while the device has no api, so an offline peer still serves its
// cached icon. `null` is the icon-less success case, not an error.
function projectIconQueryOptions(projectId: string, scope: HostForestScope) {
  const { deviceId, api } = scope;
  return queryOptions<ProjectIcon | null>({
    queryKey: hostKey(deviceId, "projects", "icon", { projectId }),
    queryFn:
      api === undefined
        ? skipToken
        : ({ signal }) =>
            forestRead(deviceId, () =>
              api.run(api.projects.icon({ projectId }), { signal }),
            ),
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
    meta: { silentError: true },
  });
}

// Undefined while not known. Unknown is not icon-less, so a repo with a logo
// never shows the generated tile on its way there.
export function useProjectIcon(
  projectId: string,
  deviceId?: string,
): string | null | undefined {
  const { data } = useQuery(
    projectIconQueryOptions(projectId, useDeviceApi(deviceId)),
  );
  return data ? `data:${data.mime};base64,${data.base64}` : data;
}
