import { packageScriptsContract } from "@shigomori/contracts/modules/packageScripts";
import { useMutation } from "@tanstack/react-query";
import type {
  PackageScriptSortMode,
  PackageScriptsResult,
  Worktree,
} from "@shigomori/contracts/schemas";
import {
  sortEntries,
  type SortableEntry,
} from "@shigomori/ui/views/worktreeDetail/scripts/sortPackageScripts.ts";
import type * as Effect from "effect/Effect";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import { hostView } from "@/hooks/remote/useHostView";
import { showing, useRegistry } from "@/lib/runtime/viewHooks";

export function sortedScripts(
  pkg: PackageScriptsResult | null | undefined,
): SortableEntry[] {
  return pkg
    ? sortEntries(Object.entries(pkg.scripts), pkg.sort, pkg.usage, pkg.order)
    : [];
}

// Shows at once in this worktree's list. What the host stored follows: an
// order comes back with the names only other branches have.
function useArrange<T>(
  { projectId, id }: Worktree,
  edit: (pkg: PackageScriptsResult, value: T) => PackageScriptsResult,
  save: (api: HostApi, value: T) => Effect.Effect<void, unknown>,
  errorTitle: string,
) {
  const { api, deviceId } = useHostScope();
  const registry = useRegistry();
  return useMutation<void, Error, T>({
    mutationFn: (value) =>
      showing(
        registry,
        hostView(deviceId, packageScriptsContract, "watch", {
          projectId,
          worktreeId: id,
        }),
        (pkg) => pkg && edit(pkg, value),
        () => api.run(save(api, value)),
      ),
    meta: { errorTitle },
  });
}

export const useSetPackageScriptSort = (worktree: Worktree) =>
  useArrange<PackageScriptSortMode>(
    worktree,
    (pkg, sort) => ({ ...pkg, sort }),
    (api, mode) =>
      api.packageScripts.setSort({ projectId: worktree.projectId, mode }),
    "Couldn't save script sort preference",
  );

export const useSetPackageScriptOrder = (worktree: Worktree) =>
  useArrange<readonly string[]>(
    worktree,
    (pkg, order) => ({ ...pkg, order }),
    (api, arranged) =>
      api.packageScripts.setOrder({ projectId: worktree.projectId, arranged }),
    "Couldn't save script order",
  );

export const useSetLaunchRowScript = (worktree: Worktree) =>
  useArrange<{ scriptName: string; onRow: boolean }>(
    worktree,
    (pkg, { scriptName, onRow }) =>
      pkg.launchRow.includes(scriptName) === onRow
        ? pkg
        : {
            ...pkg,
            launchRow: onRow
              ? [...pkg.launchRow, scriptName]
              : pkg.launchRow.filter((name) => name !== scriptName),
          },
    (api, { scriptName, onRow }) =>
      api.packageScripts.setLaunchRow({
        projectId: worktree.projectId,
        scriptName,
        onRow,
      }),
    "Couldn't update the Launch section",
  );
