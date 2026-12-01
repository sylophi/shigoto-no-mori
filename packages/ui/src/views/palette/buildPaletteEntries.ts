import type {
  PaletteEntry,
  PalettePage,
  PaletteProject,
} from "./paletteEntries.ts";
import { isCloneableRemote } from "@shigomori/contracts/predicates/remoteUrl";
import {
  type ForestItem,
  groupKeyOf,
  mirrorBadgeOf,
  type MirrorPair,
  mirrorPairsOf,
  worktreeAt,
  worktreeRowKey,
  worktreeShelfOf,
} from "../../lib/forest.ts";
import { rankByScore, scoreFields } from "../../lib/fuzzyMatch.ts";
import { isAnchoredPath } from "@shigomori/contracts/projectPaths";
import { isHiddenByPrefix } from "@shigomori/contracts/sharedSettings";
import {
  worktreeLastActivityAt,
  type Project,
} from "@shigomori/contracts/schemas";
import { ownerOf } from "../sidebar/sidebarRow.ts";
import type { SidebarDeviceBadge } from "../sidebar/DeviceBadgeView.tsx";
import { worktreeTitle } from "../../lib/worktreeTitle.ts";

export interface PaletteList {
  entries: PaletteEntry[];
  entryKeyOf: (rowKey: string) => string;
}

interface BuildPaletteEntriesArgs {
  items: readonly ForestItem[];
  mirrors: readonly MirrorPair[];
  deviceBadges: ReadonlyMap<string, SidebarDeviceBadge>;
  hiddenPrefixes: readonly string[];
  allowAgentWorking: boolean;
  visits: Record<string, number>;
}

export function buildPaletteEntries({
  items,
  mirrors,
  deviceBadges,
  hiddenPrefixes,
  allowAgentWorking,
  visits,
}: BuildPaletteEntriesArgs): PaletteList {
  const { keptOf, foldedOf } = mirrorPairsOf(mirrors);
  const entries: PaletteEntry[] = [];
  const listed = new Map(
    items.flatMap(({ device, worktrees }) =>
      worktrees.map((worktree) => [
        worktreeAt(device.deviceId, worktree.id),
        worktreeRowKey(device, worktree.id),
      ]),
    ),
  );
  const folds = new Map<string, string>();

  for (const { device, project, worktrees, pullRequests } of items) {
    for (const worktree of worktrees) {
      const at = worktreeAt(device.deviceId, worktree.id);
      const key = worktreeRowKey(device, worktree.id);
      const kept = keptOf.get(at);
      const keptKey = kept && listed.get(kept);
      if (keptKey !== undefined) {
        folds.set(key, keptKey);
        continue;
      }
      const pr = pullRequests[worktree.branch];
      entries.push({
        key,
        deviceId: device.deviceId,
        worktree,
        project,
        device: device.isThisDevice ? undefined : device,
        mirror: mirrorBadgeOf(foldedOf.get(at), deviceBadges),
        pr,
        hidden: isHiddenByPrefix(worktree, hiddenPrefixes),
        shelf: worktreeShelfOf(worktree, pr, [], allowAgentWorking),
      });
    }
  }

  const entryKeyOf = (rowKey: string) => folds.get(rowKey) ?? rowKey;
  const lastVisit = new Map<string, number>();
  for (const [rowKey, order] of Object.entries(visits)) {
    const key = entryKeyOf(rowKey);
    lastVisit.set(key, Math.max(lastVisit.get(key) ?? 0, order));
  }
  const visitOrder = (entry: PaletteEntry) => lastVisit.get(entry.key) ?? 0;
  const sorted = entries.toSorted(
    (a, b) =>
      Number(isSunk(a)) - Number(isSunk(b)) ||
      visitOrder(b) - visitOrder(a) ||
      worktreeLastActivityAt(b.worktree) - worktreeLastActivityAt(a.worktree) ||
      a.worktree.name.localeCompare(b.worktree.name),
  );
  return { entries: sorted, entryKeyOf };
}

const isSunk = (entry: PaletteEntry) => entry.shelf !== null;

// Skip the current worktree (first by recency) so Cmd+K Enter switches to the
// previous one.
export function initialPaletteKey(
  entries: readonly PaletteEntry[],
  currentKey: string | undefined,
): string {
  const [first, second] = entries;
  if (first?.key === currentKey && second) return second.key;
  return first?.key ?? "";
}

export function rankPaletteEntries(
  query: string,
  entries: readonly PaletteEntry[],
): readonly PaletteEntry[] {
  if (!query) return entries.filter((entry) => !entry.hidden);
  return rankByScore(query, entries, entryFields, entryWeight);
}

const entryFields = ({ worktree, project, device, pr }: PaletteEntry) => [
  worktree.branch,
  worktree.rebasing ?? "",
  worktreeTitle(worktree, pr) ?? "",
  worktree.name,
  `${project.name} ${worktree.branch}`,
  device?.label ?? "",
  ...ownerNames(project),
  pr ? `#${pr.number}` : "",
  pr?.title ?? "",
];

const entryWeight = (entry: PaletteEntry) => (isSunk(entry) ? 0.5 : 1);

export function projectLead(
  trees: readonly PaletteEntry[],
): PaletteEntry | undefined {
  const open = trees.filter((t) => !isSunk(t) && !t.hidden);
  return open.find((t) => t.device?.reachable !== false) ?? open[0] ?? trees[0];
}

export function projectNames(project: Project): string[] {
  return [project.name, ...ownerNames(project)];
}

function ownerNames(project: Project): string[] {
  const owner = ownerOf(project);
  return owner ? [owner.name, `${owner.name}/${owner.repo}`] : [];
}

export interface ProjectGroupEntries {
  project: Project;
  deviceId: string;
  device: SidebarDeviceBadge | undefined;
  trees: PaletteEntry[];
  devices: Set<string>;
}

export function projectGroups(
  entries: readonly PaletteEntry[],
  items: readonly ForestItem[],
): Map<string, ProjectGroupEntries> {
  const groups = new Map<string, ProjectGroupEntries>();
  const keyOf = new Map<string, string>();
  for (const item of items) {
    if (item.project.pathExists === false) continue;
    const { project } = item;
    const { deviceId } = item.device;
    const device = item.device.isThisDevice ? undefined : item.device;
    const key = groupKeyOf(item);
    keyOf.set(worktreeAt(deviceId, project.id), key);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        project,
        deviceId,
        device,
        trees: [],
        devices: new Set([deviceId]),
      });
      continue;
    }
    group.devices.add(deviceId);
    if (group.device && !group.device.reachable && device?.reachable) {
      group.project = project;
      group.deviceId = deviceId;
      group.device = device;
    }
  }
  for (const entry of entries) {
    const key = keyOf.get(worktreeAt(entry.deviceId, entry.project.id));
    if (key !== undefined) groups.get(key)?.trees.push(entry);
  }
  return groups;
}

export function rankPaletteProjects(
  query: string,
  entries: readonly PaletteEntry[],
  forest: readonly ForestItem[],
): PaletteProject[] {
  if (!query) return [];
  const items = [...projectGroups(entries, forest)].map(
    ([key, { project, deviceId, device, trees, devices }]): PaletteProject => ({
      key: `project:${key}`,
      project,
      deviceId,
      device,
      lead: projectLead(trees),
      worktreeCount: trees.length,
      deviceCount: devices.size,
    }),
  );
  const ranked = rankByScore(query, items, (p) => projectNames(p.project));
  const owner = query.toLowerCase();
  return ranked.filter(
    (p, i) =>
      i < PROJECTS_SHOWN || ownerOf(p.project)?.name.toLowerCase() === owner,
  );
}

const PROJECTS_SHOWN = 3;

// Place projects or pages above worktrees when they match at least as well as
// the top worktree.
export function leadingCount<T>(
  query: string,
  ranked: readonly T[],
  fields: (item: T) => readonly string[],
  shown: readonly PaletteEntry[],
): number {
  const [entry] = shown;
  if (!entry) return ranked.length;
  const top = scoreFields(query, entryFields(entry)) * entryWeight(entry);
  const trailing = ranked.findIndex(
    (item) => scoreFields(query, fields(item)) < top,
  );
  return trailing < 0 ? ranked.length : trailing;
}

export const pageFields = ({ label, parent, aliases = [] }: PalettePage) =>
  parent ? [label, ...aliases, `${parent} ${label}`] : [label, ...aliases];

export function rankPalettePages(
  query: string,
  pages: readonly PalettePage[],
): readonly PalettePage[] {
  if (!query) return [];
  return rankByScore(query, pages, pageFields);
}

export function isProjectSource(query: string): boolean {
  const q = query.trim();
  return isAnchoredPath(q) || isCloneableRemote(q);
}

export function createTargets(
  localProjects: readonly Project[],
  shown: readonly PaletteEntry[],
  entries: readonly PaletteEntry[],
  pageProjectId: string | undefined,
): readonly Project[] {
  const order = [
    pageProjectId,
    ...shown.filter((e) => !e.device).map((e) => e.worktree.projectId),
    ...entries.filter((e) => !e.device).map((e) => e.worktree.projectId),
    ...localProjects.map((p) => p.id),
  ];
  const byId = new Map(
    localProjects.filter((p) => p.pathExists !== false).map((p) => [p.id, p]),
  );
  const seen = new Set<string>();
  const targets: Project[] = [];
  for (const id of order) {
    const project = id === undefined ? undefined : byId.get(id);
    if (!project || seen.has(project.id)) continue;
    seen.add(project.id);
    targets.push(project);
  }
  return targets;
}
