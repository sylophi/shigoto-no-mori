import { queryOptions, useQuery } from "@tanstack/react-query";
import type { RuntimeInfo } from "@shigomori/contracts/schemas";
import { type HostScope, useHostScope } from "@/hooks/remote/useHostScope";
import { queryKeysFor } from "@/lib/queryKeys";

// Shared so a read of this machine's from under a peer's scope uses the
// same cache entry.
export function runtimeInfoQueryOptions(
  scope: Pick<HostScope, "deviceId" | "api">,
  enabled = true,
) {
  const { deviceId, api } = scope;
  return queryOptions<RuntimeInfo>({
    queryKey: queryKeysFor(deviceId).runtimeInfo(),
    queryFn: ({ signal }) => api.run(api.runtime.info(), { signal }),
    staleTime: Number.POSITIVE_INFINITY,
    enabled,
    meta: { errorTitle: "Couldn't read runtime info" },
  });
}

export function useRuntimeInfo() {
  return useQuery(runtimeInfoQueryOptions(useHostScope()));
}
