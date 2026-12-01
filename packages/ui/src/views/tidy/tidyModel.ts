import {
  deriveHygieneVerdict,
  type HygieneVerdict,
  type HygieneVerdictKind,
  type Project,
  type Worktree,
  type WorktreeDiskUsage,
  type WorktreeHygiene,
} from "@shigomori/contracts/schemas";

export interface TidyEntry {
  worktree: Worktree;
  project: Project;
  verdict: HygieneVerdict;
  disk: WorktreeDiskUsage | undefined;
  diskFailed: boolean;
  // Last commit time, not backfilled from mtimes since git worktree add stamps
  // every file with now.
  ageAt: number | null;
  lastActivityAt: number | null;
}

export type TidySort = "recommended" | "size" | "age" | "project";

export const TIDY_SORT_OPTIONS = [
  { value: "recommended" as const, label: "Recommended" },
  { value: "size" as const, label: "Size" },
  { value: "age" as const, label: "Age" },
  { value: "project" as const, label: "Project" },
];

const VERDICT_RANK: Record<HygieneVerdictKind, number> = {
  merged: 0,
  absorbed: 1,
  unknown: 2,
  active: 3,
  unpushed: 4,
  dirty: 5,
  defaultBranch: 6,
};

export function buildTidyEntries(
  projects: readonly Project[],
  worktreesByProject: Map<string, readonly Worktree[]>,
  hygieneById: Map<string, WorktreeHygiene>,
  diskById: Map<string, WorktreeDiskUsage>,
  diskFailedIds: ReadonlySet<string>,
): TidyEntry[] {
  return projects.flatMap((project) =>
    (worktreesByProject.get(project.id) ?? []).map((worktree) => {
      const hygiene = hygieneById.get(worktree.id);
      const disk = diskById.get(worktree.id);
      return {
        worktree,
        project,
        disk,
        diskFailed: diskFailedIds.has(worktree.id),
        verdict: deriveHygieneVerdict(worktree, hygiene),
        ageAt: hygiene?.lastCommitAt ?? null,
        lastActivityAt: disk?.lastActivityAt ?? null,
      };
    }),
  );
}

// Unmeasured rows sink to the bottom instead of topping a destructive list.
const bytes = (entry: TidyEntry) => entry.disk?.reclaimableBytes ?? 0;
const age = (entry: TidyEntry) => entry.ageAt ?? Number.MAX_SAFE_INTEGER;
const rank = (entry: TidyEntry) => VERDICT_RANK[entry.verdict.kind];

export function sumBytes(entries: TidyEntry[]): number {
  return entries.reduce((total, entry) => total + bytes(entry), 0);
}

export function sortTidyEntries(
  entries: TidyEntry[],
  sort: TidySort,
): TidyEntry[] {
  return entries.toSorted((a, b) => {
    if (sort === "size") return bytes(b) - bytes(a);
    if (sort === "age") return age(a) - age(b);
    if (sort === "project") {
      // Tie-break by id so two projects sharing a basename don't interleave.
      const byProject =
        a.project.name.localeCompare(b.project.name) ||
        a.project.id.localeCompare(b.project.id);
      if (byProject !== 0) return byProject;
    }
    return rank(a) - rank(b) || bytes(b) - bytes(a);
  });
}

export interface TidyGroup {
  project: Project;
  entries: TidyEntry[];
  bytes: number;
}

// Assumes entries are already sorted by project.
export function groupByProject(entries: TidyEntry[]): TidyGroup[] {
  const groups: TidyGroup[] = [];
  for (const entry of entries) {
    const last = groups.at(-1);
    if (last?.project.id === entry.project.id) last.entries.push(entry);
    else groups.push({ project: entry.project, entries: [entry], bytes: 0 });
  }
  for (const group of groups) group.bytes = sumBytes(group.entries);
  return groups;
}

// Default branch is safe in git terms, but excluded since it isn't a leftover.
export function safeToRemove(entries: TidyEntry[]): TidyEntry[] {
  return entries.filter(
    (entry) => entry.verdict.safe && entry.verdict.kind !== "defaultBranch",
  );
}

export function projectCount(entries: TidyEntry[]): number {
  return new Set(entries.map((entry) => entry.project.id)).size;
}

export interface TidySummary {
  selected: TidyEntry[];
  risky: TidyEntry[];
  projectCount: number;
  reclaimBytes: number;
  reclaimPartial: boolean;
}

export function summarize(
  entries: TidyEntry[],
  selected: ReadonlySet<string>,
): TidySummary {
  const picked = entries.filter((entry) => selected.has(entry.worktree.id));
  return {
    selected: picked,
    risky: picked.filter((entry) => !entry.verdict.safe),
    projectCount: projectCount(picked),
    reclaimBytes: sumBytes(picked),
    reclaimPartial: picked.some((entry) => entry.disk === undefined),
  };
}

export type Acknowledged = ReadonlyMap<string, HygieneVerdictKind>;

export function acknowledgementOf(risky: readonly TidyEntry[]): Acknowledged {
  return new Map(risky.map((entry) => [entry.worktree.id, entry.verdict.kind]));
}

// Re-requires acknowledgement if a worktree's verdict changes (e.g. unpushed
// becomes dirty).
export function acknowledges(
  acknowledged: Acknowledged,
  risky: readonly TidyEntry[],
): boolean {
  return risky.every(
    (entry) => acknowledged.get(entry.worktree.id) === entry.verdict.kind,
  );
}

export function forcedRemoval(
  entry: TidyEntry,
  acknowledged: Acknowledged,
): boolean {
  return (
    entry.verdict.needsForce &&
    acknowledged.get(entry.worktree.id) === entry.verdict.kind
  );
}

export interface DiskUsageTotals {
  byId: Map<string, WorktreeDiskUsage>;
  failed: Set<string>;
  measuredBytes: number;
  measuredCount: number;
  totalCount: number;
  measuring: boolean;
  partial: boolean;
}
