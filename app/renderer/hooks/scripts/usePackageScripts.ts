import { queryOptions, useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead, type ReadScope } from "@/lib/queryKeys";

export function packageScriptsQuery(
  scope: ReadScope,
  projectId: string,
  worktreeId: string,
) {
  return queryOptions({
    ...hostRead(scope, "packageScripts", "list", { projectId, worktreeId }),
    // A script bumping its use count must not reshuffle the list
    // mid-interaction.
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { errorTitle: "Couldn't read scripts" },
  });
}

export function usePackageScripts(projectId: string, worktreeId: string) {
  return useQuery(packageScriptsQuery(useHostScope(), projectId, worktreeId));
}
