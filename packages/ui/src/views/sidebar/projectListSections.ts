import type { ProjectSection } from "./sidebarRow.ts";
import { type ProjectListArgs, projectHeaders } from "./buildSidebarRows.ts";
import { groupSections } from "./projectGroupOrder.ts";

export function projectListSections(forest: ProjectListArgs): ProjectSection[] {
  const { pinned, runs } = groupSections(
    projectHeaders(forest),
    (row) => row,
    forest.order,
  );
  const sections: ProjectSection[] =
    pinned.length > 0 ? [{ key: "pinned", label: null, rows: pinned }] : [];
  for (const { owner, folders, loose } of runs) {
    for (const { name, headerKey, items } of folders)
      sections.push({
        key: headerKey,
        label: owner === null ? name : `${owner.label} / ${name}`,
        folder: name,
        rows: items,
      });
    if (loose.length > 0)
      sections.push({
        key: owner?.headerKey ?? "all",
        label: owner?.label ?? null,
        rows: loose,
      });
  }
  return sections;
}
