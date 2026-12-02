import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  PackageScriptSortMode,
  PackageScriptsResult,
} from "@shigomori/contracts/schemas";
import {
  sortEntries,
  type SortableEntry,
} from "@shigomori/ui/views/worktreeDetail/scripts/sortPackageScripts.ts";
import { useOptimisticPreference } from "@/hooks/ui/useOptimisticPreference";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostKey, hostRead, type ReadScope } from "@/lib/queryKeys";

const DEFAULT_MODE: PackageScriptSortMode = "frequent";

const sortRead = (scope: ReadScope, projectId: string) =>
  hostRead(scope, "packageScripts", "getSort", {
    projectId,
    knowsManual: true,
  });

const orderRead = (scope: ReadScope, projectId: string) =>
  hostRead(scope, "packageScripts", "getOrder", { projectId });

function usePackageScriptSort(projectId: string) {
  return useQuery({
    ...sortRead(useHostScope(), projectId),
    staleTime: Number.POSITIVE_INFINITY,
    meta: { errorTitle: "Couldn't read script sort preference" },
  });
}

export function useSetPackageScriptSort(projectId: string) {
  const scope = useHostScope();
  const { api } = scope;
  return useOptimisticPreference<PackageScriptSortMode>(
    sortRead(scope, projectId).queryKey,
    async (mode) => {
      await api.run(api.packageScripts.setSort({ projectId, mode }));
    },
    "Couldn't save script sort preference",
  );
}

const NO_ORDER: readonly string[] = [];

function usePackageScriptOrder(
  projectId: string,
  sortMode: PackageScriptSortMode,
) {
  return useQuery({
    ...orderRead(useHostScope(), projectId),
    enabled: sortMode === "manual",
    staleTime: Number.POSITIVE_INFINITY,
    meta: { errorTitle: "Couldn't read script order" },
  });
}

export function useSortedPackageScripts(
  projectId: string,
  pkg: PackageScriptsResult | null | undefined,
): { sortMode: PackageScriptSortMode; sorted: SortableEntry[] } {
  const { data: sortMode = DEFAULT_MODE } = usePackageScriptSort(projectId);
  const { data: order = NO_ORDER } = usePackageScriptOrder(projectId, sortMode);
  const sorted = pkg
    ? sortEntries(Object.entries(pkg.scripts), sortMode, pkg.usage, order)
    : [];
  return { sortMode, sorted };
}

// The arranged order is also the optimistic value. The refetch once the
// write settles brings in names only other branches have.
export function useSetPackageScriptOrder(projectId: string) {
  const scope = useHostScope();
  const { api } = scope;
  return useOptimisticPreference<string[]>(
    orderRead(scope, projectId).queryKey,
    async (arranged) => {
      await api.run(api.packageScripts.setOrder({ projectId, arranged }));
    },
    "Couldn't save script order",
  );
}

// The picks ride every worktree's listing, so the optimistic value goes into
// each cached listing. Only the last write refetches: a refetch while another
// toggle is in flight would drop that toggle's pin until it settles.
export function useSetLaunchRowScript(projectId: string) {
  const { api, deviceId } = useHostScope();
  const queryClient = useQueryClient();
  const queryKey = hostKey(deviceId, "packageScripts", "list", { projectId });
  const mutationKey = ["setLaunchRow", ...queryKey];
  return useMutation<void, Error, { scriptName: string; onRow: boolean }>({
    mutationKey,
    mutationFn: async ({ scriptName, onRow }) => {
      await api.run(
        api.packageScripts.setLaunchRow({ projectId, scriptName, onRow }),
      );
    },
    onMutate: ({ scriptName, onRow }) => {
      void queryClient.cancelQueries({ queryKey });
      queryClient.setQueriesData<PackageScriptsResult | null>(
        { queryKey },
        (pkg) => {
          if (!pkg || pkg.launchRow.includes(scriptName) === onRow) {
            return pkg;
          }
          return {
            ...pkg,
            launchRow: onRow
              ? [...pkg.launchRow, scriptName]
              : pkg.launchRow.filter((name) => name !== scriptName),
          };
        },
      );
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) > 1) return;
      return queryClient.invalidateQueries({ queryKey });
    },
    meta: { errorTitle: "Couldn't update the Launch section" },
  });
}
