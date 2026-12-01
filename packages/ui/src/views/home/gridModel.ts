import type { GroupWork } from "./ProjectGridView.tsx";
import { worktreeLastActivityAt } from "@shigomori/contracts/schemas";
import {
  buildPaletteEntries,
  projectGroups,
  projectLead,
  type ProjectGroupEntries,
} from "../palette/buildPaletteEntries.ts";
import type { SidebarDeviceBadge } from "../sidebar/DeviceBadgeView.tsx";
import { projectListSections } from "../sidebar/projectListSections.ts";
import type { ProjectSection } from "../sidebar/sidebarRow.ts";
import type { ProjectListArgs } from "../sidebar/buildSidebarRows.ts";

export type GridInput = ProjectListArgs & {
  deviceBadges: ReadonlyMap<string, SidebarDeviceBadge>;
  visits: Record<string, number>;
};

export function buildGrid({
  items,
  deviceBadges,
  visits,
  ...forest
}: GridInput): {
  sections: ProjectSection[];
  work: Map<string, GroupWork>;
} {
  // A tile's work is its projects' on the picked device alone.
  const picked =
    forest.deviceFilter === null
      ? items
      : items.filter((item) => item.device.deviceId === forest.deviceFilter);
  const { entries } = buildPaletteEntries({
    items: picked,
    mirrors: forest.mirrors,
    deviceBadges,
    hiddenPrefixes: forest.hiddenPrefixes,
    allowAgentWorking: forest.allowAgentWorking,
    visits,
  });
  return {
    sections: projectListSections({ items, ...forest }),
    work: workByGroup(projectGroups(entries, picked)),
  };
}

function workByGroup(
  groups: ReadonlyMap<string, ProjectGroupEntries>,
): Map<string, GroupWork> {
  return new Map(
    [...groups].map(([key, { project, deviceId, trees }]) => {
      const shown = trees.filter((entry) => !entry.hidden);
      const prs = new Set(
        shown.flatMap((entry) =>
          entry.pr?.state === "OPEN" ? [entry.pr.number] : [],
        ),
      );
      return [
        key,
        {
          lead: projectLead(trees),
          project,
          deviceId,
          lastActivity: Math.max(
            0,
            ...shown.map((entry) => worktreeLastActivityAt(entry.worktree)),
          ),
          openPullRequests: prs.size,
        },
      ];
    }),
  );
}
