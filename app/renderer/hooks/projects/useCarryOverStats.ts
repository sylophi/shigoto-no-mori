import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { CarryOverStat } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";

export function useCarryOverStats(projectId: string, paths: string[]) {
  const { api, keys } = useHostScope();
  const sorted = [...new Set(paths)].toSorted();
  return useQuery<Record<string, CarryOverStat>>({
    queryKey: keys.carryOverStats(projectId, sorted),
    queryFn: ({ signal }) =>
      api.run(api.projects.carryOverStats({ projectId, paths: sorted }), {
        signal,
      }),
    enabled: sorted.length > 0,
    // Keep the other rows' badges up while a changed set loads.
    placeholderData: keepPreviousData,
    meta: { silentError: true },
  });
}
