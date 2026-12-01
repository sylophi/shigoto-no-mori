import { useQueries } from "@tanstack/react-query";
import type { DiskUsageTotals } from "@shigomori/ui/views/tidy/tidyModel.ts";
import type {
  Project,
  WorktreeDiskUsage,
  WorktreeHygiene,
} from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";

export interface ProjectHygiene {
  byId: Map<string, WorktreeHygiene>;
  loading: boolean;
}

function combineHygiene(
  results: readonly {
    data: readonly WorktreeHygiene[] | undefined;
    isPending: boolean;
  }[],
): ProjectHygiene {
  const byId = new Map<string, WorktreeHygiene>();
  for (const result of results) {
    for (const facts of result.data ?? []) byId.set(facts.worktreeId, facts);
  }
  return { byId, loading: results.some((result) => result.isPending) };
}

export function useAllProjectHygiene(
  projects: readonly Project[],
): ProjectHygiene {
  const { api, keys } = useHostScope();
  return useQueries({
    queries: projects.map((project) => ({
      queryKey: keys.worktreeHygiene(project.id),
      queryFn: ({ signal }) =>
        api.run(api.hygiene.list({ projectId: project.id }), { signal }),
      // Matches the disk cache's TTL, so an alt-tab doesn't re-probe every
      // repo. Removals invalidate explicitly.
      staleTime: 60_000,
      // Avoids one toast per project if a directory moved.
      meta: { silentError: true },
    })),
    // Module-scoped because TanStack Query compares combine by identity.
    combine: combineHygiene,
  });
}

export interface DiskUsageTarget {
  projectId: string;
  id: string;
}

export function useWorktreeDiskUsage(
  worktrees: DiskUsageTarget[],
): DiskUsageTotals {
  const { api, keys } = useHostScope();
  return useQueries({
    queries: worktrees.map(({ projectId, id }) => ({
      queryKey: keys.worktreeDiskUsage(projectId, id),
      queryFn: ({ signal }) =>
        api.run(api.hygiene.diskUsage({ projectId, worktreeId: id }), {
          signal,
        }),
      // Matches host cache TTL.
      staleTime: 60_000,
      meta: { silentError: true },
    })),
    combine: (results): DiskUsageTotals => {
      const byId = new Map<string, WorktreeDiskUsage>();
      const failed = new Set<string>();
      let measuredBytes = 0;
      let partial = false;
      results.forEach((result, index) => {
        if (result.isError) {
          const target = worktrees[index];
          if (target) failed.add(target.id);
          return;
        }
        if (!result.data) return;
        byId.set(result.data.worktreeId, result.data);
        measuredBytes += result.data.reclaimableBytes;
        if (result.data.partial) partial = true;
      });
      return {
        byId,
        failed,
        measuredBytes,
        measuredCount: byId.size,
        totalCount: results.length,
        measuring: results.some((result) => result.isPending),
        partial,
      };
    },
  });
}
