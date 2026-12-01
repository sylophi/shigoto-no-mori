import {
  placeByStack,
  pullRequestStackFor,
  trunkOf,
} from "@shigomori/contracts/pullRequestStack";
import { groupPrefixOf } from "@shigomori/contracts/sharedSettings";
import {
  deviceFiling,
  type ForestGroup,
  type ForestItem,
  forestGroups,
  groupShelfOf,
  mirrorBadgeOf,
  type MirrorPair,
  mirrorPairsOf,
  projectGroupKey,
  worktreeAt,
  worktreeRowKey,
} from "../../lib/forest.ts";
import type { Worktree, WorktreeSortMode } from "@shigomori/contracts/schemas";
import type { SidebarDeviceBadge } from "./DeviceBadgeView.tsx";
import {
  ALL_KEY,
  groupSections,
  ownerKeyOf,
  type ProjectGroupOrder,
} from "./projectGroupOrder.ts";
import {
  GROUP_SHELVES,
  type GroupShelf,
  type ProjectListRow,
  type RemoteProjectMember,
  type SidebarRow,
  type SidebarViewModel,
} from "./sidebarRow.ts";
import { sortWorktrees } from "../../lib/sortWorktrees.ts";

export type GroupKeySet = Pick<ReadonlySet<string>, "has">;

export interface BuildSidebarRowsArgs {
  items: readonly ForestItem[];
  deviceFilter: string | null;
  openKey: string | null;
  inline: { collapsed: GroupKeySet } | null;
  order: ProjectGroupOrder;
  worktreeSort: (groupKey: string) => WorktreeSortMode;
  openShelves: Record<GroupShelf, GroupKeySet>;
  hiddenPrefixes: readonly string[];
  allowAgentWorking: boolean;
  byPrefix: {
    prefixes: readonly string[];
    shut: (groupKey: string, prefix: string) => boolean;
  } | null;
  arrangeMode: boolean;
  byOwner: { shut: ReadonlySet<string> } | null;
  shutFolders: ReadonlySet<string>;
  mirrors: readonly MirrorPair[];
  // Includes peers hidden by deviceFilter so kept mirror rows can badge their
  // folded peer.
  deviceBadges: ReadonlyMap<string, SidebarDeviceBadge>;
}

// Deliberately not memoized: O(rows) to rebuild and inputs change with every
// render.
export function buildSidebarRows({
  items,
  openKey,
  inline,
  order,
  worktreeSort,
  openShelves,
  hiddenPrefixes,
  allowAgentWorking,
  byPrefix,
  arrangeMode,
  byOwner,
  shutFolders,
  deviceFilter,
  mirrors,
  deviceBadges,
}: BuildSidebarRowsArgs): SidebarViewModel {
  if (arrangeMode) {
    const rows: SidebarRow[] = items
      .filter((item) => item.device.isThisDevice)
      .map(({ project, device }) => ({
        kind: "project",
        key: `p:${project.id}`,
        groupId: project.id,
        groupKey: projectGroupKey(project, device),
        project,
        local: true,
        expanded: false,
        pinned: false,
        folder: null,
        folders: [],
        section: ALL_KEY,
        devices: [],
        members: [],
      }));
    return {
      rows,
      emptyMessage: null,
      revealKey: (projectId) => headerKeyIfPresent(rows, projectId),
    };
  }

  const pairs = mirrorPairsOf(mirrors);
  const groups = shownGroups(items, order, deviceFilter);
  const file = groupFiler({
    groups,
    openShelves,
    hiddenPrefixes,
    allowAgentWorking,
    deviceFilter,
    mirrors,
    pairs,
    deviceBadges,
  });
  const chunks: Chunk[] = [];
  let pinned: SidebarRow | undefined;
  const shutFoldRows = new Map<string, string>();
  const filedKeys = new Map<string, string>();
  const hide = (rows: readonly WorktreeRow[], foldKey: string) => {
    for (const row of rows) shutFoldRows.set(row.key, foldKey);
  };
  // A repo registered twice produces two groups with the same key and opens as
  // both.
  const open =
    inline === null ? groups.filter((group) => group.key === openKey) : [];
  const inProject = open.length > 0;
  for (const group of inProject ? open : groups) {
    const { id: groupId, key: groupKey } = group;
    const [lead] = group.picked;
    const isFolded =
      inline === null ? undefined : inline.collapsed.has(groupKey);
    const rowsDrawn = inProject || isFolded === false;
    const filed = file(group);
    const { visible, shelves } = filed;
    for (const row of [visible, ...GROUP_SHELVES.map((s) => shelves[s])].flat())
      filedKeys.set(worktreeAt(row.deviceId, row.worktree.id), row.key);
    const header = projectHeader(group, filed, {
      order,
      byOwner: byOwner !== null,
      expanded: inProject,
      folded: isFolded,
    });
    const rows: SidebarRow[] = [];
    chunks.push({ header, rows });
    // Skip pinning when a repo is registered twice so each group keeps its own
    // header.
    if (inProject && open.length === 1) pinned = header;
    if (lead.project.pathExists === false) continue;
    if (!rowsDrawn) {
      if (isFolded) {
        hide(visible, header.key);
        for (const shelf of GROUP_SHELVES) hide(shelves[shelf], header.key);
      }
      continue;
    }
    if (filed.unlisted !== null) {
      const { kind, item } = filed.unlisted;
      rows.push({
        kind,
        key: `${kind === "worktree-skeleton" ? "sk" : "err"}:${item.project.id}`,
        groupId,
      });
    }
    const trunk = group.picked
      .map((item) => trunkOf(item.worktrees))
      .find((branch) => branch !== undefined);
    const prs = lead.pullRequests;
    const placed = (filedRows: WorktreeRow[]): SidebarRow[] =>
      placeByStack(
        sortWorktrees(filedRows, worktreeSort(groupKey), (row) => row.worktree),
        (row) => row.worktree.branch,
        prs,
        trunk,
      ).map(({ item, position, rail }) => {
        item.stack = position;
        item.stackRail = rail;
        return item;
      });
    const foldRows = (
      foldedRows: WorktreeRow[],
      shown: boolean,
      foldKey: string,
    ): SidebarRow[] => {
      if (shown) return placed(foldedRows);
      hide(foldedRows, foldKey);
      return [];
    };
    // File an entire stack under its lowest listed layer's prefix so its rail
    // stays intact.
    const { prefixes, shut } = byPrefix ?? NO_PREFIX_GROUPS;
    const stackOf = (worktree: Worktree) =>
      worktree.detached
        ? null
        : pullRequestStackFor(prs, worktree.branch, trunk);
    const stackPrefix = new Map<
      string,
      { index: number; prefix: string | null }
    >();
    for (const { worktree } of visible) {
      const stack = stackOf(worktree);
      const bottom = stack?.entries[0]?.branch;
      if (!stack || bottom === undefined) continue;
      const held = stackPrefix.get(bottom);
      if (held && held.index <= stack.index) continue;
      stackPrefix.set(bottom, {
        index: stack.index,
        prefix: groupPrefixOf(worktree, prefixes),
      });
    }
    const rest: WorktreeRow[] = [];
    const grouped = new Map<string, WorktreeRow[]>();
    for (const row of visible) {
      const bottom = stackOf(row.worktree)?.entries[0]?.branch;
      const prefix =
        bottom === undefined
          ? groupPrefixOf(row.worktree, prefixes)
          : (stackPrefix.get(bottom)?.prefix ?? null);
      if (prefix === null) {
        rest.push(row);
        continue;
      }
      const bucket = grouped.get(prefix) ?? [];
      grouped.set(prefix, bucket);
      bucket.push(row);
    }
    rows.push(...placed(rest));
    for (const prefix of prefixes) {
      const bucket = grouped.get(prefix);
      if (!bucket) continue;
      const groupOpen = !shut(groupKey, prefix);
      const headerKey = `g:${groupId}:${prefix}`;
      rows.push(
        {
          kind: "worktree-group",
          key: headerKey,
          groupId,
          groupKey,
          prefix,
          count: bucket.length,
          expanded: groupOpen,
        },
        ...foldRows(bucket, groupOpen, headerKey),
      );
    }
    for (const shelf of GROUP_SHELVES) {
      const shelfRows = shelves[shelf];
      if (shelfRows.length === 0) continue;
      const shelfOpen = openShelves[shelf].has(groupKey);
      const shelfKey = `${shelf}:${groupId}`;
      rows.push(
        {
          kind: "group-shelf",
          key: shelfKey,
          groupId,
          groupKey,
          shelf,
          count: shelfRows.length,
          expanded: shelfOpen,
        },
        ...foldRows(shelfRows, shelfOpen, shelfKey),
      );
    }
  }

  const drawn = inProject
    ? chunks.flatMap(({ header, rows }) =>
        header === pinned ? rows : [header, ...rows],
      )
    : listRows(
        chunks,
        order,
        byOwner?.shut ?? EMPTY,
        shutFolders,
        (key, foldKey) => shutFoldRows.set(key, foldKey),
      );
  return {
    rows: drawn,
    pinned,
    level: inProject ? openKey : inline === null ? null : undefined,
    emptyMessage: null,
    revealKey: (_projectId, worktreeId, deviceId) => {
      const shown = (key: string | undefined): string | undefined => {
        if (key === undefined) return undefined;
        if (drawn.some((r) => r.key === key)) return key;
        return shown(shutFoldRows.get(key));
      };
      // Return null while unlisted so reveal waits for the row instead of
      // settling on the header.
      const at = worktreeAt(deviceId, worktreeId);
      const kept = pairs.keptOf.get(at);
      return (
        shown(filedKeys.get(at)) ?? shown(kept && filedKeys.get(kept)) ?? null
      );
    },
  };
}

const NO_PREFIX_GROUPS: NonNullable<BuildSidebarRowsArgs["byPrefix"]> = {
  prefixes: [],
  shut: () => false,
};

const emptyShelves = <T>(): Record<GroupShelf, T[]> => ({
  agentWorking: [],
  shelved: [],
  hidden: [],
});

function headerKeyIfPresent(rows: SidebarRow[], projectId: string) {
  const key = `p:${projectId}`;
  return rows.some((r) => r.key === key) ? key : null;
}

interface Chunk {
  header: ProjectListRow;
  rows: SidebarRow[];
}

const EMPTY: ReadonlySet<string> = new Set();

const rowsOf = ({ header, rows }: Chunk): SidebarRow[] => [header, ...rows];

function listRows(
  chunks: readonly Chunk[],
  order: ProjectGroupOrder,
  shutOwners: ReadonlySet<string>,
  shutFolders: ReadonlySet<string>,
  hide: (key: string, foldKey: string) => void,
): SidebarRow[] {
  const { pinned, runs } = groupSections(
    chunks,
    (chunk) => chunk.header,
    order,
  );
  const lead = pinned.flatMap(rowsOf);
  const after: SidebarRow[] = [];
  for (const { owner, section, items, folders, loose } of runs) {
    if (owner !== null) {
      const expanded = !shutOwners.has(owner.key);
      after.push({
        kind: "owner-header",
        key: owner.headerKey,
        ownerKey: owner.key,
        label: owner.label,
        count: items.length,
        expanded,
      });
      if (!expanded) {
        for (const row of items.flatMap(rowsOf)) hide(row.key, owner.headerKey);
        continue;
      }
    }
    for (const folder of folders) {
      const expanded = !shutFolders.has(folder.foldKey);
      after.push({
        kind: "project-folder",
        key: folder.headerKey,
        section,
        foldKey: folder.foldKey,
        name: folder.name,
        groupKeys: folder.groupKeys,
        count: folder.items.length,
        expanded,
      });
      for (const row of folder.items.flatMap(rowsOf))
        if (expanded) after.push({ ...row, nested: true });
        else hide(row.key, folder.headerKey);
    }
    after.push(...loose.flatMap(rowsOf));
  }
  const end = lead.at(-1);
  if (end?.kind === "project" && after.length > 0)
    lead[lead.length - 1] = { ...end, pinnedEnd: true };
  return [...lead, ...after];
}

interface ShownGroup extends ForestGroup {
  picked: [ForestItem, ...ForestItem[]];
}

function shownGroups(
  items: readonly ForestItem[],
  order: ProjectGroupOrder,
  deviceFilter: string | null,
): ShownGroup[] {
  const rankOf = (group: ForestGroup) =>
    order.groups.get(group.id) ?? order.groups.size;
  return forestGroups(items)
    .toSorted((a, b) => rankOf(a) - rankOf(b))
    .flatMap((group) => {
      const [first, ...rest] = group.items.filter(
        (item) =>
          deviceFilter === null || item.device.deviceId === deviceFilter,
      );
      return first ? [{ ...group, picked: [first, ...rest] }] : [];
    });
}

interface FiledGroup {
  visible: WorktreeRow[];
  shelves: Record<GroupShelf, WorktreeRow[]>;
  unlisted: {
    kind: "worktree-skeleton" | "worktree-error";
    item: ForestItem;
  } | null;
}

// Fold a mirror only when its kept row is visible, or behind the same shelf of
// the same group, so a healthy worktree never vanishes behind a loading,
// failed, or filtered kept copy.
function groupFiler({
  groups,
  openShelves,
  hiddenPrefixes,
  allowAgentWorking,
  deviceFilter,
  mirrors,
  pairs: { keptOf, foldedOf },
  deviceBadges,
}: Pick<
  BuildSidebarRowsArgs,
  | "openShelves"
  | "hiddenPrefixes"
  | "allowAgentWorking"
  | "deviceFilter"
  | "mirrors"
  | "deviceBadges"
> & {
  groups: readonly ShownGroup[];
  pairs: ReturnType<typeof mirrorPairsOf>;
}): (group: ShownGroup) => FiledGroup {
  const files = deviceFiling(deviceFilter, mirrors);
  const shelfOf = (worktree: Worktree) =>
    groupShelfOf(worktree, hiddenPrefixes, allowAgentWorking);
  const rowOf = (
    { device, pullRequests }: ForestItem,
    worktree: Worktree,
    group: ShownGroup,
  ): WorktreeRow => {
    const folded = foldedOf.get(worktreeAt(device.deviceId, worktree.id));
    return {
      kind: "worktree",
      key: worktreeRowKey(device, worktree.id),
      deviceId: device.deviceId,
      worktree,
      device: device.isThisDevice ? undefined : device,
      mirror: mirrorBadgeOf(folded, deviceBadges),
      mirrorWorktreeId: folded?.worktreeId,
      pr: pullRequests[worktree.branch],
      stack: null,
      shelf: shelfOf(worktree),
      groupId: group.id,
    };
  };
  // Keep peer worktrees visible even when the local listing is loading or
  // failed.
  const groupRows = (group: ShownGroup): WorktreeRow[] =>
    group.items.flatMap((item) =>
      item.listing === "ready" && item.project.pathExists !== false
        ? item.worktrees
            .filter((worktree) => files(item.device.deviceId, worktree.id))
            .map((worktree) => rowOf(item, worktree, group))
        : [],
    );
  const filed = new Map(groups.map((group) => [group, groupRows(group)]));
  const listed = new Map<
    string,
    { groupId: string; shelf: GroupShelf | null; shown: boolean }
  >();
  for (const [group, rows] of filed)
    for (const { deviceId, worktree, shelf } of rows)
      listed.set(worktreeAt(deviceId, worktree.id), {
        groupId: group.id,
        shelf,
        shown: shelf === null || openShelves[shelf].has(group.key),
      });
  const foldedInto = ({ deviceId, worktree, shelf, groupId }: WorktreeRow) => {
    const kept = keptOf.get(worktreeAt(deviceId, worktree.id));
    const into = kept && listed.get(kept);
    if (!into) return false;
    return (
      into.shown ||
      (shelf !== null && into.shelf === shelf && into.groupId === groupId)
    );
  };
  return (group) => {
    const visible: WorktreeRow[] = [];
    const shelves = emptyShelves<WorktreeRow>();
    for (const row of filed.get(group) ?? [])
      if (!foldedInto(row))
        (row.shelf === null ? visible : shelves[row.shelf]).push(row);
    const pending = group.picked.find((item) => item.listing !== "ready");
    return {
      visible,
      shelves,
      unlisted:
        pending === undefined
          ? null
          : {
              kind:
                pending.listing === "loading"
                  ? "worktree-skeleton"
                  : "worktree-error",
              item: pending,
            },
    };
  };
}

function projectHeader(
  group: ShownGroup,
  { visible, unlisted }: FiledGroup,
  {
    order,
    byOwner,
    expanded,
    folded,
  }: {
    order: ProjectGroupOrder;
    byOwner: boolean;
    expanded: boolean;
    folded: boolean | undefined;
  },
): ProjectListRow {
  const [{ project, device }] = group.picked;
  const peers = group.picked.filter((item) => !item.device.isThisDevice);
  const section = byOwner ? ownerKeyOf(project) : ALL_KEY;
  const rowsDrawn = expanded || folded === false;
  const missing = project.pathExists === false;
  return {
    kind: "project",
    key: `p:${group.id}`,
    groupId: group.id,
    groupKey: group.key,
    project,
    local: device.isThisDevice,
    expanded,
    folded,
    pinned: order.pinned.has(group.key),
    folder: order.folders.get(group.key) ?? null,
    folders: [...(order.filed.get(section)?.keys() ?? [])],
    section,
    // Exclude primary checkouts and omit while any listing is incomplete.
    branches:
      rowsDrawn || missing || unlisted !== null
        ? undefined
        : visible.filter((row) => !row.worktree.isPrimary).length,
    devices: deviceBadgesOf(peers),
    members: membersOf(peers),
  };
}

export type ProjectListArgs = Pick<
  BuildSidebarRowsArgs,
  | "items"
  | "deviceFilter"
  | "order"
  | "hiddenPrefixes"
  | "allowAgentWorking"
  | "mirrors"
> & { byOwner: boolean };

export function projectHeaders({
  items,
  order,
  byOwner,
  ...forest
}: ProjectListArgs): ProjectListRow[] {
  const groups = shownGroups(items, order, forest.deviceFilter);
  const file = groupFiler({
    ...forest,
    groups,
    pairs: mirrorPairsOf(forest.mirrors),
    openShelves: NO_SHELVES,
    deviceBadges: new Map(),
  });
  return groups.map((group) =>
    projectHeader(group, file(group), {
      order,
      byOwner,
      expanded: false,
      folded: undefined,
    }),
  );
}

const NO_SHELVES: Record<GroupShelf, GroupKeySet> = {
  agentWorking: EMPTY,
  shelved: EMPTY,
  hidden: EMPTY,
};

type WorktreeRow = Extract<SidebarRow, { kind: "worktree" }>;

function membersOf(items: readonly ForestItem[]): RemoteProjectMember[] {
  const members = new Map<string, RemoteProjectMember>();
  for (const { device, project } of items) {
    if (!members.has(device.deviceId)) {
      members.set(device.deviceId, {
        deviceId: device.deviceId,
        deviceLabel: device.label,
        deviceIcon: device.icon,
        project,
      });
    }
  }
  return [...members.values()];
}

function deviceBadgesOf(items: readonly ForestItem[]): SidebarDeviceBadge[] {
  const badges = new Map<string, SidebarDeviceBadge>();
  for (const { device } of items) {
    if (!badges.has(device.deviceId)) badges.set(device.deviceId, device);
  }
  return [...badges.values()];
}
