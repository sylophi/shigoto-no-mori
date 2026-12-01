import { assertNever } from "./utils.ts";
import type { Project, ProjectSortMode } from "@shigomori/contracts/schemas";

// `manual` preserves the stored, drag-arranged order.
export function sortProjects(
  projects: readonly Project[],
  mode: ProjectSortMode,
): readonly Project[] {
  return sortByProject(projects, mode, (project) => project);
}

export function sortByProject<T>(
  items: readonly T[],
  mode: ProjectSortMode,
  projectOf: (item: T) => Project,
): readonly T[] {
  const byName = (a: T, b: T) =>
    projectOf(a).name.localeCompare(projectOf(b).name);
  switch (mode) {
    case "manual":
      return items;
    case "alphabetical":
      return items.toSorted(byName);
    case "recent":
      return items.toSorted((a, b) => {
        const diff =
          (projectOf(b).lastUsed ?? 0) - (projectOf(a).lastUsed ?? 0);
        return diff !== 0 ? diff : byName(a, b);
      });
    case "frequent":
      return items.toSorted((a, b) => {
        const diff =
          (projectOf(b).recentCount ?? 0) - (projectOf(a).recentCount ?? 0);
        return diff !== 0 ? diff : byName(a, b);
      });
    default:
      return assertNever(mode);
  }
}
