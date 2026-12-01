import { queryOptions, useQuery } from "@tanstack/react-query";
import type { CarryOverCandidate } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { type HostForestScope } from "@/hooks/remote/hostForestScope";
import { queryKeysFor } from "@/lib/queryKeys";

// Unioned across the primary and every worktree on one device.
export function carryOverListingQueryOptions(
  projectId: string,
  relative: string,
  scope: HostForestScope,
  { ruleIgnored = false }: { ruleIgnored?: boolean } = {},
) {
  const { deviceId, api } = scope;
  return queryOptions<readonly CarryOverCandidate[]>({
    queryKey: queryKeysFor(deviceId).carryOverListing(
      projectId,
      relative,
      ruleIgnored,
    ),
    queryFn: ({ signal }) => {
      if (!api) return [];
      return api.run(
        api.projects.carryOverListing({
          projectId,
          relative,
          ...(ruleIgnored && { ruleIgnored }),
        }),
        { signal },
      );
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
