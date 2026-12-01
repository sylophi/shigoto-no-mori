import type { HostApi } from "@/hooks/remote/useHostScope";
import type { ForestItem } from "@shigomori/ui/lib/forest.ts";
import type { ProjectGroupOrder } from "@shigomori/ui/views/sidebar/projectGroupOrder.ts";
import { projectListSections } from "@shigomori/ui/views/sidebar/projectListSections.ts";
import type { ProjectSection } from "@shigomori/ui/views/sidebar/sidebarRow.ts";

// Whatever the device filter shows: creating is not browsing.
export function buildCreateSections({
  items,
  order,
  byOwner,
  commandableApi,
}: {
  items: readonly ForestItem[];
  order: ProjectGroupOrder;
  byOwner: boolean;
  commandableApi: (deviceId: string) => HostApi | undefined;
}): ProjectSection[] {
  return projectListSections({
    items: items.flatMap((item) =>
      item.project.pathExists !== false &&
      (item.device.isThisDevice ||
        commandableApi(item.device.deviceId) !== undefined)
        ? [{ ...item, worktrees: [], listing: "ready" as const }]
        : [],
    ),
    deviceFilter: null,
    order,
    hiddenPrefixes: [],
    allowAgentWorking: false,
    byOwner,
    mirrors: [],
  });
}
