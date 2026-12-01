// Gathered once for the page: one hook call per row would mean one fan-out per
// row.
import type { Project } from "@shigomori/contracts/schemas";
import { useProjects } from "@/hooks/projects/useProjects";
import { useRemoteForests } from "@/hooks/remote/useRemoteForests";
import { useAllProjectWorktrees } from "@/hooks/worktrees/useWorktrees";
import type { HostChip } from "@shigomori/ui/views/remote/DeviceHostsView.tsx";

export type HostChipIndex = {
  byDevice: ReadonlyMap<string, HostChip[]>;
  localLoading: boolean;
  // Only meaningful for a reachable peer: a disconnected device's queries are
  // disabled.
  remoteLoading: boolean;
};

export function useHostChipIndex(localDeviceId: string): HostChipIndex {
  const projectsQuery = useProjects();
  const localProjects: readonly Project[] = projectsQuery.data ?? [];
  const localWorktrees = useAllProjectWorktrees(localProjects);
  const forests = useRemoteForests();

  const byDevice = new Map<string, HostChip[]>();
  byDevice.set(
    localDeviceId,
    localProjects.map((project, index) => ({
      projectId: project.id,
      name: project.name,
      worktrees: localWorktrees[index]?.data?.length ?? 0,
    })),
  );
  for (const item of forests.items) {
    const chips = byDevice.get(item.device.deviceId) ?? [];
    chips.push({
      projectId: item.project.id,
      name: item.project.name,
      worktrees: item.worktrees.length,
    });
    byDevice.set(item.device.deviceId, chips);
  }

  return {
    byDevice,
    localLoading: projectsQuery.isLoading,
    remoteLoading: forests.loading,
  };
}
