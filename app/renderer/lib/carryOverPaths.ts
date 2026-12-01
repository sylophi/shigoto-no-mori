// A manual entry naming the same path wins. One rule, so the Configure
// page and the transplant review agree on what a new worktree gets.
import { normalizeRelPath } from "@shigomori/contracts/git/gitPaths";
import type {
  CarryOverEntry,
  WorktreeIncludeStatus,
} from "@shigomori/contracts/schemas";

export function worktreeIncludeExtras(
  entries: readonly CarryOverEntry[],
  useWorktreeInclude: boolean,
  status: WorktreeIncludeStatus | null | undefined,
): string[] {
  if (!useWorktreeInclude || !status?.fileExists) return [];
  const manualPaths = new Set(entries.map((e) => normalizeRelPath(e.path)));
  return status.matchedPaths.flatMap((raw) => {
    const p = normalizeRelPath(raw);
    return manualPaths.has(p) ? [] : [p];
  });
}
