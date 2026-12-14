// Shared by the sidebar, the home grid and the palette, so all three list the
// same projects.
import { useAllProjectShigomoriConfigs } from "@/hooks/config/useShigomoriConfig";
import { useAllProjectPullRequests } from "@/hooks/projects/useProjectPullRequests";
import { useProjects } from "@/hooks/projects/useProjects";
import {
  useGroupProjectsByOwner,
  useProjectSort,
} from "@/hooks/projects/useProjectSort";
import { useMirrorPairs } from "@/hooks/remote/useMirrors";
import { useRemoteForests } from "@/hooks/remote/useRemoteForests";
import { useClientFlag } from "@/hooks/config/useSidebarMarks";
import { usePinnedProjects } from "@/hooks/sharedSettings/usePinnedProjects";
import { useProjectFolders } from "@/hooks/sharedSettings/useProjectFolders";
import { useWorktreePrefixes } from "@/hooks/sharedSettings/useWorktreePrefixes";
import { useAllProjectWorktrees } from "@/hooks/worktrees/useWorktrees";
import type { ForestItem } from "@shigomori/ui/lib/forest.ts";
import { showPrimaryInInbox } from "@shigomori/ui/lib/showPrimaryInInbox.ts";
import { sortByProject } from "@shigomori/ui/lib/sortProjects.ts";
import { projectGroupOrder } from "@shigomori/ui/views/sidebar/projectGroupOrder.ts";
import { useDeviceBadges, useThisDevice } from "./deviceBadges";
import { useDeviceFilter } from "./deviceFilter";

export function useForestSources({
  arrangeMode = false,
  inboxFacts = false,
}: {
  // Arranging is about this machine's project order and ignores the
  // filter.
  arrangeMode?: boolean;
  inboxFacts?: boolean;
} = {}) {
  const { data: projects = [], isLoading } = useProjects();
  const sortMode = useProjectSort();
  const groupByOwner = useGroupProjectsByOwner();
  const pinned = usePinnedProjects();
  const folders = useProjectFolders();
  // Drag-reorder writes the stored order. That's safe because dragging needs
  // arrange mode, only reachable under the manual sort, where the orders match.
  const orderedProjects = sortByProject(projects, sortMode, (p) => p);
  const worktreeQueries = useAllProjectWorktrees(orderedProjects);
  const pullRequestQueries = useAllProjectPullRequests(orderedProjects);
  const configQueries = useAllProjectShigomoriConfigs(
    inboxFacts ? orderedProjects : [],
  );
  const remote = useRemoteForests({ inboxFacts });
  const mirrors = useMirrorPairs();
  // Off the registry, not the rows: a kept row keeps naming the folded side's
  // device while the filter hides that device's rows.
  const deviceBadges = useDeviceBadges();
  const thisDevice = useThisDevice();
  const hiddenPrefixes = useWorktreePrefixes("hidden");
  const groupedPrefixes = useWorktreePrefixes("grouped");
  const allowAgentWorking = useClientFlag("allowAgentWorking");
  const filter = useDeviceFilter();
  const activeFilter = arrangeMode ? null : filter.selected;
  const items: ForestItem[] = [
    ...orderedProjects.map((project, i): ForestItem => {
      const query = worktreeQueries[i];
      return {
        device: thisDevice,
        project,
        worktrees: query?.data ?? [],
        listing: query?.isLoading
          ? "loading"
          : query?.error
            ? "error"
            : "ready",
        pullRequests: pullRequestQueries[i]?.data ?? {},
        showPrimaryInInbox: showPrimaryInInbox(configQueries[i]?.data),
      };
    }),
    ...remote.items,
  ];
  return {
    projects,
    loading: isLoading || remote.loading,
    devicesFailed: remote.devicesFailed,
    failedListings:
      worktreeQueries.filter((query) => query.error).length +
      remote.listingsFailed,
    sortMode,
    groupByOwner,
    items,
    deviceFilter: activeFilter?.deviceId ?? null,
    // Over every device's projects, so a pick narrows the tree without
    // reordering it.
    order: projectGroupOrder({ items, sortMode, pinned, folders }),
    mirrors,
    deviceBadges,
    hiddenPrefixes,
    allowAgentWorking,
    groupedPrefixes,
    filter,
    activeFilter,
  };
}
