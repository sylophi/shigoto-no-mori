// Tildified, since the device that clones expands `~` itself.
import type { Project } from "@shigomori/contracts/schemas";
import {
  getBrowseLeafSegment,
  getBrowseParentPath,
  normalizeForSubmit,
  tildify,
} from "@shigomori/contracts/projectPaths";

// Counted off the device's registered projects, the only evidence of its
// layout a peer can see. Ties go to the earliest, the sidebar's order.
export function defaultCloneParent(
  projects: readonly Pick<Project, "path">[],
  home: string | null,
): string {
  const counts = new Map<string, number>();
  for (const project of projects) {
    const parent = getBrowseParentPath(project.path);
    if (parent !== null) counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [parent, count] of counts) {
    if (count > bestCount) {
      best = parent;
      bestCount = count;
    }
  }
  return best === null ? "~/" : tildify(best, home);
}

// The source's own layout, its home swapped for the destination's. A
// checkout outside the source's home falls back to defaultCloneParent.
export function moveCloneParent(input: {
  sourcePath: string;
  sourceHome: string | null | undefined;
  destinationHome: string | null;
  destinationProjects: readonly Pick<Project, "path">[];
}): string {
  const sourceParent = getBrowseParentPath(input.sourcePath);
  const alike =
    sourceParent === null ? null : tildify(sourceParent, input.sourceHome);
  return alike?.startsWith("~")
    ? alike
    : defaultCloneParent(input.destinationProjects, input.destinationHome);
}

export function cloneIntoOf(
  parent: string,
  sourcePath: string,
): { parentDir: string; name: string } {
  return {
    parentDir: normalizeForSubmit(parent),
    name: getBrowseLeafSegment(sourcePath),
  };
}
