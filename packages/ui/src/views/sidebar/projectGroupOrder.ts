import type { Project, ProjectSortMode } from "@shigomori/contracts/schemas";
import { type ForestItem, forestGroups } from "../../lib/forest.ts";
import { sortByProject } from "../../lib/sortProjects.ts";
import { type Owner, ownerOf, type ProjectListRow } from "./sidebarRow.ts";

export interface ProjectGroupOrder {
  groups: ReadonlyMap<string, number>;
  owners: ReadonlyMap<string, { rank: number; label: string }>;
  pinned: ReadonlySet<string>;
  folders: ReadonlyMap<string, string>;
  filed: Filed;
}

// Computed across all devices before device filtering so filtering never
// reorders or relabels groups.
export function projectGroupOrder({
  items,
  sortMode,
  pinned,
  folders,
}: {
  items: readonly ForestItem[];
  sortMode: ProjectSortMode;
  pinned: ReadonlySet<string>;
  folders: ReadonlyMap<string, string>;
}): ProjectGroupOrder {
  const entries = forestGroups(items).map(
    ({ id, key, items: [lead, ...rest] }) => ({
      groupKey: key,
      groupId: id,
      project: withMergedUsage(lead.project, rest),
    }),
  );
  const groups = new Map<string, number>();
  const owners = new Map<string, Owner>();
  sortByProject(entries, sortMode, (entry) => entry.project).forEach(
    (entry, rank) => {
      groups.set(entry.groupId, rank);
      const owner = ownerOf(entry.project);
      if (owner && !owners.has(owner.key)) owners.set(owner.key, owner);
    },
  );
  const seen = new Set<string>();
  const onTwoHosts = new Set<string>();
  for (const { name } of owners.values()) {
    const folded = name.toLowerCase();
    if (seen.has(folded)) onTwoHosts.add(folded);
    seen.add(folded);
  }
  const labeled = [...owners].map(
    ([key, { host, name }]) =>
      [
        key,
        onTwoHosts.has(name.toLowerCase()) ? `${host}/${name}` : name,
      ] as const,
  );
  const ranked =
    sortMode === "alphabetical"
      ? labeled.toSorted(([, a], [, b]) => a.localeCompare(b))
      : labeled;
  return {
    groups,
    owners: new Map(ranked.map(([key, label], rank) => [key, { rank, label }])),
    pinned,
    folders,
    filed: filedFolders(entries, folders),
  };
}

// Built across all devices so folder renames reach projects hidden by the
// device filter.
function filedFolders(
  entries: readonly { groupKey: string; project: Project }[],
  folders: ReadonlyMap<string, string>,
): Filed {
  const filed = new Map<string, Map<string, string[]>>();
  const named = entries.flatMap((entry) => {
    const name = folders.get(entry.groupKey);
    return name === undefined ? [] : [{ ...entry, name }];
  });
  for (const { groupKey, project, name } of named.toSorted((a, b) =>
    a.name.localeCompare(b.name),
  ))
    for (const section of [ALL_KEY, ownerKeyOf(project)]) {
      const byName = filed.get(section) ?? new Map<string, string[]>();
      filed.set(section, byName);
      const keys = byName.get(name) ?? [];
      byName.set(name, keys);
      // A repo registered twice produces two entries under one key.
      if (!keys.includes(groupKey)) keys.push(groupKey);
    }
  return filed;
}

function withMergedUsage(
  project: Project,
  others: readonly ForestItem[],
): Project {
  return {
    ...project,
    lastUsed: Math.max(
      project.lastUsed ?? 0,
      ...others.map((item) => item.project.lastUsed ?? 0),
    ),
    recentCount: others.reduce(
      (sum, item) => sum + (item.project.recentCount ?? 0),
      project.recentCount ?? 0,
    ),
  };
}

type Filed = ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;

export const ownerKeyOf = (project: Project) =>
  ownerOf(project)?.key ?? NO_OWNER_KEY;

// Must not contain "/" so they can never collide with real owner keys.
const NO_OWNER_KEY = "none";
export const ALL_KEY = "all";

export function groupSections<T>(
  items: readonly T[],
  headerOf: (item: T) => Pick<ProjectListRow, "pinned" | "section" | "folder">,
  order: ProjectGroupOrder,
): { pinned: T[]; runs: OwnerRun<T>[] } {
  const pinned = items.filter((item) => headerOf(item).pinned);
  const bySection = new Map<string, T[]>();
  for (const item of items) {
    const header = headerOf(item);
    if (header.pinned) continue;
    const run = bySection.get(header.section);
    if (run) run.push(item);
    else bySection.set(header.section, [item]);
  }
  const split = bySection.size > 1;
  const rankOf = (key: string) =>
    order.owners.get(key)?.rank ?? order.owners.size;
  const runs = [...bySection]
    .toSorted(([a], [b]) => rankOf(a) - rankOf(b))
    .map(([section, run]): OwnerRun<T> => {
      const loose: T[] = [];
      const byFolder = new Map<string, T[]>();
      for (const item of run) {
        const { folder } = headerOf(item);
        if (folder === null) {
          loose.push(item);
          continue;
        }
        const filed = byFolder.get(folder);
        if (filed) filed.push(item);
        else byFolder.set(folder, [item]);
      }
      const folders = [...(order.filed.get(section) ?? [])].flatMap(
        ([name, groupKeys]) => {
          const filed = byFolder.get(name);
          if (filed === undefined) return [];
          const foldKey = `${section}\n${name}`;
          return [
            {
              name,
              foldKey,
              headerKey: `f:${foldKey}`,
              groupKeys,
              items: filed,
            },
          ];
        },
      );
      return {
        owner: split
          ? {
              key: section,
              headerKey: `o:${section}`,
              label: order.owners.get(section)?.label ?? "No remote",
            }
          : null,
        section,
        items: run,
        folders,
        loose,
      };
    });
  return { pinned, runs };
}

interface OwnerRun<T> {
  owner: { key: string; headerKey: string; label: string } | null;
  section: string;
  items: T[];
  folders: {
    name: string;
    foldKey: string;
    headerKey: string;
    groupKeys: readonly string[];
    items: T[];
  }[];
  loose: T[];
}
