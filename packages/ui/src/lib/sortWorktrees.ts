import { assertNever } from "./utils.ts";
import {
  type Worktree,
  type WorktreeSortMode,
  worktreeLastActivityAt,
} from "@shigomori/contracts/schemas";

// The primary checkouts lead whatever the mode, as the CLI lists them, this
// machine's first.
export function sortWorktrees<T>(
  items: readonly T[],
  mode: WorktreeSortMode,
  worktreeOf: (item: T) => Worktree,
): T[] {
  const key = sortKey(mode);
  return items.toSorted((a, b) => {
    const wa = worktreeOf(a);
    const wb = worktreeOf(b);
    if (wa.isPrimary || wb.isPrimary) {
      return Number(wb.isPrimary) - Number(wa.isPrimary);
    }
    const diff = key(wb) - key(wa);
    return diff !== 0 ? diff : byName(wa, wb);
  });
}

function sortKey(mode: WorktreeSortMode): (worktree: Worktree) => number {
  switch (mode) {
    case "name":
      return () => 0;
    case "recent":
      return worktreeLastActivityAt;
    case "created":
      // Unknown (the host couldn't read when it was added) sorts last.
      return (worktree) => worktree.createdAt ?? 0;
    default:
      return assertNever(mode);
  }
}

// One collator for every comparison: localeCompare with options
// builds a fresh one per call.
const collator = new Intl.Collator(undefined, { numeric: true });
const byName = (a: Worktree, b: Worktree) => collator.compare(a.name, b.name);
