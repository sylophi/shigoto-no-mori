import { readStoredJson, writeStored } from "@/lib/localStorage";
// A revision, not a time, so a clock step can't reorder it. Keyed by the
// sidebar's row key, device-qualified since the same repo on two machines
// can carry the same worktree id.
const VISITS_KEY = "recentWorktree.visits";
const MAX_VISITS = 100;

// A corrupt record's non-numbers are dropped, so the sort always compares
// numbers.
export function readWorktreeVisits(): Record<string, number> {
  const stored = readStoredJson<Record<string, unknown>>(VISITS_KEY, {});
  return Object.fromEntries(
    Object.entries(stored).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === "number" && Number.isFinite(entry[1]),
    ),
  );
}

export function recordWorktreeVisit(rowKey: string): void {
  const visits = readWorktreeVisits();
  visits[rowKey] = Math.max(0, ...Object.values(visits)) + 1;
  const newest = Object.entries(visits)
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, MAX_VISITS);
  writeStored(VISITS_KEY, JSON.stringify(Object.fromEntries(newest)));
}
