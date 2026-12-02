import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function useCarryOverStats(projectId: string, paths: string[]) {
  const sorted = [...new Set(paths)].toSorted();
  return useQuery({
    ...hostRead(useHostScope(), "projects", "carryOverStats", {
      projectId,
      paths: sorted,
    }),
    enabled: sorted.length > 0,
    // Keep the other rows' badges up while a changed set loads.
    placeholderData: keepPreviousData,
    meta: { silentError: true },
  });
}
