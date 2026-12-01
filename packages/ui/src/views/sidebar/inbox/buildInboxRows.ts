import {
  pullRequestStackPosition,
  type StackPosition,
  trunkOf,
} from "@shigomori/contracts/pullRequestStack";
import { groupPrefixOf } from "@shigomori/contracts/sharedSettings";
import {
  deviceFiling,
  type ForestDevice,
  type ForestItem,
  mirrorBadgeOf,
  type MirrorPair,
  mirrorPairsOf,
  worktreeAt,
  worktreeRowKey,
  worktreeShelfOf,
} from "../../../lib/forest.ts";
import type { Project, PullRequest } from "@shigomori/contracts/schemas";
import type { SidebarDeviceBadge } from "../DeviceBadgeView.tsx";
import {
  INBOX_SHELVES,
  type InboxShelf,
  type SidebarRow,
  type SidebarViewModel,
} from "../sidebarRow.ts";
import { byInboxRank, inboxRank, type InboxRank } from "./inboxRank.ts";

interface BuildInboxRowsArgs {
  items: readonly ForestItem[];
  deviceFilter: string | null;
  mirrors: readonly MirrorPair[];
  deviceBadges: ReadonlyMap<string, SidebarDeviceBadge>;
  openShelves: ReadonlySet<string>;
  hiddenPrefixes: readonly string[];
  groupedPrefixes: readonly string[];
  shutGroups: ReadonlySet<string>;
  allowAgentWorking: boolean;
  pinWaiting: boolean;
}

interface Entry extends InboxRank {
  project: Project;
  pr: PullRequest | undefined;
  stack: StackPosition | null;
  at: string;
  key: string;
  device: ForestDevice;
  mirror: SidebarDeviceBadge | undefined;
  mirrorWorktreeId: string | undefined;
  shelf: InboxShelf | null;
}

function worktreeRow(entry: Entry): SidebarRow {
  return {
    kind: "inbox-worktree",
    key: entry.key,
    deviceId: entry.device.deviceId,
    worktree: entry.worktree,
    project: entry.project,
    pr: entry.pr,
    stack: entry.stack,
    device: entry.device.isThisDevice ? undefined : entry.device,
    mirror: entry.mirror,
    mirrorWorktreeId: entry.mirrorWorktreeId,
    shelf: entry.shelf,
  };
}

export function buildInboxRows({
  items,
  deviceFilter,
  mirrors,
  deviceBadges,
  openShelves,
  hiddenPrefixes,
  groupedPrefixes,
  shutGroups,
  allowAgentWorking,
  pinWaiting,
}: BuildInboxRowsArgs): SidebarViewModel {
  const { keptOf, foldedOf } = mirrorPairsOf(mirrors);

  const files = deviceFiling(deviceFilter, mirrors);
  // Only mark primaries leftOut once config is loaded (false, not undefined).
  const leftOut = new Set<string>();
  const listed: Entry[] = [];
  for (const item of items) {
    if (item.project.pathExists === false) continue;
    const { device, project, pullRequests: prs } = item;
    const trunk = trunkOf(item.worktrees);
    for (const worktree of item.worktrees) {
      if (!files(device.deviceId, worktree.id)) continue;
      const at = worktreeAt(device.deviceId, worktree.id);
      if (worktree.isPrimary && item.showPrimaryInInbox !== true) {
        if (item.showPrimaryInInbox === false) leftOut.add(at);
        continue;
      }
      const pr = prs[worktree.branch];
      const folded = foldedOf.get(at);
      listed.push({
        ...inboxRank(worktree, pinWaiting),
        project,
        pr,
        stack: pullRequestStackPosition(prs, worktree.branch, trunk),
        at,
        key: worktreeRowKey(device, worktree.id),
        device,
        mirror: mirrorBadgeOf(folded, deviceBadges),
        mirrorWorktreeId: folded?.worktreeId,
        shelf: worktreeShelfOf(worktree, pr, hiddenPrefixes, allowAgentWorking),
      });
    }
  }

  const live: Entry[] = [];
  const shelves: Record<InboxShelf, Entry[]> = {
    agentWorking: [],
    shelved: [],
    merged: [],
    hidden: [],
  };
  const shelfOf = new Map<string, InboxShelf>();
  const filed = new Map<string, string>();
  // Only fold a mirror into a kept entry in the same shelf/live box so a
  // shelved copy doesn't hide a live one.
  const boxOf = new Map(listed.map((entry) => [entry.at, entry.shelf]));
  for (const entry of listed) {
    const kept = keptOf.get(entry.at);
    if (kept !== undefined && boxOf.get(kept) === entry.shelf) continue;
    filed.set(entry.at, entry.key);
    if (entry.shelf === null) {
      live.push(entry);
    } else {
      shelves[entry.shelf].push(entry);
      shelfOf.set(entry.key, entry.shelf);
    }
  }

  const total = Object.values(shelves).reduce(
    (sum, entries) => sum + entries.length,
    live.length,
  );
  const rest: Entry[] = [];
  const grouped = new Map<string, Entry[]>();
  const groupOf = new Map<string, string>();
  for (const entry of live) {
    const prefix = groupPrefixOf(entry.worktree, groupedPrefixes);
    if (prefix === null) {
      rest.push(entry);
      continue;
    }
    const entries = grouped.get(prefix) ?? [];
    grouped.set(prefix, entries);
    entries.push(entry);
    groupOf.set(entry.key, prefix);
  }
  const rows: SidebarRow[] = rest.toSorted(byInboxRank).map(worktreeRow);
  for (const prefix of groupedPrefixes) {
    const entries = grouped.get(prefix);
    if (!entries) continue;
    const expanded = !shutGroups.has(prefix);
    rows.push({
      kind: "inbox-group",
      key: `group:${prefix}`,
      prefix,
      count: entries.length,
      expanded,
    });
    if (!expanded) continue;
    rows.push(...entries.toSorted(byInboxRank).map(worktreeRow));
  }
  for (const shelf of INBOX_SHELVES) {
    const entries = shelves[shelf];
    if (entries.length === 0) continue;
    const expanded = openShelves.has(shelf);
    rows.push({
      kind: "inbox-shelf",
      key: `shelf:${shelf}`,
      shelf,
      count: entries.length,
      expanded,
    });
    if (!expanded) continue;
    rows.push(...entries.toSorted(byInboxRank).map(worktreeRow));
  }

  return {
    rows,
    emptyMessage:
      total === 0 &&
      items.every(
        (item) =>
          item.listing === "ready" ||
          (deviceFilter !== null && item.device.deviceId !== deviceFilter),
      )
        ? "No worktrees yet."
        : null,
    leftOut: (worktreeId, deviceId) =>
      leftOut.has(worktreeAt(deviceId, worktreeId)),
    revealKey: (_projectId, worktreeId, deviceId) => {
      const at = worktreeAt(deviceId, worktreeId);
      const kept = keptOf.get(at);
      const key = filed.get(at) ?? (kept && filed.get(kept));
      if (key === undefined) return null;
      const shelf = shelfOf.get(key);
      if (shelf && !openShelves.has(shelf)) return `shelf:${shelf}`;
      const group = groupOf.get(key);
      if (group !== undefined && shutGroups.has(group)) return `group:${group}`;
      return rows.some((r) => r.key === key) ? key : null;
    },
  };
}
