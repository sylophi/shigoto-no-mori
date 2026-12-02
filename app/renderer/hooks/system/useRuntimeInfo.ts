import { queryOptions, useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead, type ReadScope } from "@/lib/queryKeys";

// Shared so a read of this machine's from under a peer's scope uses the
// same cache entry.
export function runtimeInfoQueryOptions(scope: ReadScope, enabled = true) {
  return queryOptions({
    ...hostRead(scope, "runtime", "info"),
    staleTime: Number.POSITIVE_INFINITY,
    enabled,
    meta: { errorTitle: "Couldn't read runtime info" },
  });
}

export function useRuntimeInfo() {
  return useQuery(runtimeInfoQueryOptions(useHostScope()));
}
