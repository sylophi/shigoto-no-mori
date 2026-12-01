// Shared so the carry-over picker and .worktreeinclude resolution agree on what
// "gitignored" means.

// Mirrors how `git check-ignore` resolves nested paths against `--directory`
// output.
export function makeIgnoreMatcher(
  paths: readonly string[],
): (relative: string) => boolean {
  const set = new Set(paths);
  return (relative) => {
    if (!relative) return false;
    if (set.has(relative)) return true;
    if (set.has(`${relative}/`)) return true;
    const parts = relative.split("/");
    for (let i = 1; i < parts.length; i++) {
      if (set.has(`${parts.slice(0, i).join("/")}/`)) return true;
    }
    return false;
  };
}

export function normalizeRelPath(p: string): string {
  return p
    .split("/")
    .filter((seg) => seg.length > 0)
    .join("/");
}
