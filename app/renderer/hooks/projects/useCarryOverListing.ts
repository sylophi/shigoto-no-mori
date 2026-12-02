import { queryOptions, useQuery } from "@tanstack/react-query";
import type { CarryOverCandidate } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { type HostForestScope } from "@/hooks/remote/hostForestScope";
import { hostKey } from "@/lib/queryKeys";

// Unioned across the primary and every worktree on one device.
export function carryOverListingQueryOptions(
  projectId: string,
  relative: string,
  scope: HostForestScope,
  { ruleIgnored = false }: { ruleIgnored?: boolean } = {},
) {
  const { deviceId, api } = scope;
  const input = { projectId, relative, ...(ruleIgnored && { ruleIgnored }) };
  return queryOptions<readonly CarryOverCandidate[]>({
    queryKey: hostKey(deviceId, "projects", "carryOverListing", input),
    queryFn: ({ signal }) => {
      if (!api) return [];
      return api.run(api.projects.carryOverListing(input), { signal });
    },
    enabled: api !== undefined && deviceId !== "",
    // Each fetch walks every checkout's ignored tree, so Cmd-Tabbing while
    // the picker is open shouldn't re-walk them.
    staleTime: 15_000,
    meta: { errorTitle: "Couldn't read folder" },
  });
}

export function useCarryOverListing(projectId: string, relative: string) {
  return useQuery(
    carryOverListingQueryOptions(projectId, relative, useHostScope()),
  );
}
