import { assertNever } from "../../../lib/utils.ts";
import type {
  PackageScriptSortMode,
  PackageScriptUsage,
} from "@shigomori/contracts/schemas";

export interface SortableEntry {
  name: string;
  command: string;
}

const byUsage =
  (
    field: "lastUsed" | "recentCount",
    usage: Record<string, PackageScriptUsage>,
  ) =>
  (a: SortableEntry, b: SortableEntry) => {
    const diff = (usage[b.name]?.[field] ?? 0) - (usage[a.name]?.[field] ?? 0);
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  };

export function sortEntries(
  entries: ReadonlyArray<[string, string]>,
  mode: PackageScriptSortMode,
  usage: Record<string, PackageScriptUsage>,
  order: readonly string[],
): SortableEntry[] {
  const mapped: SortableEntry[] = entries.map(([name, command]) => ({
    name,
    command,
  }));
  switch (mode) {
    case "manifest":
      return mapped;
    case "manual": {
      // Stored places first, then the rest (added since, or never arranged) in
      // file order.
      const rank = new Map(order.map((name, i) => [name, i]));
      const unranked = order.length;
      return mapped.toSorted(
        (a, b) =>
          (rank.get(a.name) ?? unranked) - (rank.get(b.name) ?? unranked),
      );
    }
    case "alphabetical":
      return mapped.toSorted((a, b) => a.name.localeCompare(b.name));
    case "recent":
      return mapped.toSorted(byUsage("lastUsed", usage));
    case "frequent":
      return mapped.toSorted(byUsage("recentCount", usage));
    default:
      return assertNever(mode);
  }
}

// Pins only count under the "manual" sort. Null leaves the row to show as many
// as fit.
export function pinnedEntries(
  sorted: SortableEntry[],
  mode: PackageScriptSortMode,
  launchRow: readonly string[],
): SortableEntry[] | null {
  if (mode !== "manual") return null;
  const pinned = new Set(launchRow);
  const onRow = sorted.filter((entry) => pinned.has(entry.name));
  return onRow.length > 0 ? onRow : null;
}
