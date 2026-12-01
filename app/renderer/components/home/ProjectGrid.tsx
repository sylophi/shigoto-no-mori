// Same projects, order, filter and owner split as the sidebar list
// (forestSources.ts), so the grid and the list never disagree.
import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { ProjectIcon } from "@/components/shared/ProjectIcon";
import { useRepoDescription } from "@/hooks/projects/useRepoDescription";
import { useQuickCreateWorktree } from "@/hooks/worktrees/useQuickCreateWorktree";
import { useWarmWorktreePage } from "@/hooks/worktrees/useWarmWorktreePage";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { readWorktreeVisits } from "@/lib/recentWorktrees";
import { useDeviceIcons } from "@/hooks/config/useSidebarMarks";
import { useForestSources } from "@/components/sidebar/forestSources";
import {
  ProjectGroupActions,
  useProjectGroup,
} from "@/components/sidebar/ProjectGroupActions";
import { useLocateProject } from "@/components/sidebar/LocateProjectPicker";
import {
  FolderDragContext,
  useFolderDrag,
  useFolderDropTarget,
} from "@/components/sidebar/ProjectFolder";
import type {
  ProjectListRow,
  ProjectSection,
} from "@shigomori/ui/views/sidebar/sidebarRow.ts";
import { buildGrid } from "@shigomori/ui/views/home/gridModel.ts";
import {
  type GroupWork,
  FolderSectionTargetView,
  ProjectGridLayoutView,
  ProjectGridView,
  ProjectTileView,
} from "@shigomori/ui/views/home/ProjectGridView.tsx";

export function ProjectGrid() {
  const sources = useForestSources();
  // Read once per visit: the page is up between visits, never during one.
  const [visits] = useState(readWorktreeVisits);
  const { sections, work } = buildGrid({
    items: sources.items,
    deviceFilter: sources.deviceFilter,
    order: sources.order,
    hiddenPrefixes: sources.hiddenPrefixes,
    allowAgentWorking: sources.allowAgentWorking,
    byOwner: sources.groupByOwner,
    mirrors: sources.mirrors,
    deviceBadges: sources.deviceBadges,
    visits,
  });

  return (
    <ProjectGridView
      grid={
        sections.length > 0 ? (
          <FolderDragContext>
            <Grid sections={sections} work={work} />
          </FolderDragContext>
        ) : null
      }
      empty={
        sources.loading
          ? null
          : sources.activeFilter
            ? `No projects on ${sources.activeFilter.label}.`
            : "No projects yet."
      }
    />
  );
}

function Grid({
  sections,
  work,
}: {
  sections: readonly ProjectSection[];
  work: ReadonlyMap<string, GroupWork>;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const columns = useColumnCount(gridRef);
  const { toPageOn } = useWorktreeNav();
  const { openCreateForm } = useQuickCreateWorktree();
  const open = ({ lead, project, deviceId }: GroupWork) => {
    if (lead) {
      toPageOn(lead.deviceId, "detail", {
        projectId: lead.worktree.projectId,
        worktreeId: lead.worktree.id,
      });
    } else {
      openCreateForm(project.id, deviceId);
    }
  };
  const folderTargets = new Map<string, ReactNode>();
  for (const { key, folder, rows } of sections)
    if (folder !== undefined && rows[0])
      folderTargets.set(
        key,
        <FolderSectionTarget
          id={key}
          section={rows[0].section}
          folder={folder}
        />,
      );
  return (
    <ProjectGridLayoutView
      sections={sections}
      columns={columns}
      gridRef={gridRef}
      folderTargets={folderTargets}
      tiles={
        new Map(
          sections.flatMap((section) =>
            section.rows.map((row) => {
              const tileWork = work.get(row.groupKey);
              return [
                row.key,
                <ProjectTile
                  key={row.key}
                  row={row}
                  work={tileWork}
                  onOpen={() => tileWork && open(tileWork)}
                />,
              ] as const;
            }),
          ),
        )
      }
    />
  );
}

function FolderSectionTarget({
  id,
  section,
  folder,
}: {
  id: string;
  section: string;
  folder: string;
}) {
  const { setNodeRef, dropping } = useFolderDropTarget(id, {
    kind: "folder",
    section,
    name: folder,
  });
  return <FolderSectionTargetView dropRef={setNodeRef} dropping={dropping} />;
}

// In spacing steps (w-60), so it grows with the phone layout's scale.
const TILE_MIN_STEPS = 60;
// The grid's gap-x-3, which is how the hook reads a step in pixels.
const GAP_STEPS = 3;

function useColumnCount(ref: RefObject<HTMLElement | null>): number {
  const [columns, setColumns] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(el).columnGap);
      const tile = (gap / GAP_STEPS) * TILE_MIN_STEPS;
      const fit = Math.floor((el.clientWidth + gap) / (tile + gap));
      setColumns(Number.isFinite(fit) ? Math.max(1, fit) : 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return columns;
}

function ProjectTile({
  row,
  work,
  onOpen,
}: {
  row: ProjectListRow;
  work: GroupWork | undefined;
  onOpen: () => void;
}) {
  const showBadges = useDeviceIcons().projects;
  const { project, branches, pinned } = row;
  const [hovered, setHovered] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { group, icon } = useProjectGroup(row);
  const missing = project.pathExists === false;
  const description = useRepoDescription(
    icon.projectId,
    icon.deviceId,
    !missing,
  );
  const { relocating, onLocate, picker } = useLocateProject(group, missing);
  const lead = work?.lead;
  const warm = useWarmWorktreePage();
  const drag = useFolderDrag({
    id: row.groupId,
    project,
    item: { section: row.section, groupKey: row.groupKey, folder: row.folder },
    disabled: pinned,
    droppable: row.folder === null,
  });
  return (
    <ProjectTileView
      drag={drag}
      row={row}
      work={work}
      showBadges={showBadges}
      description={description}
      missing={missing}
      relocating={relocating}
      onLocate={onLocate}
      unlisted={!missing && lead === undefined && branches === undefined}
      onOpen={onOpen}
      warm={lead && (() => warm(lead.device?.deviceId, lead.worktree))}
      onHover={setHovered}
      triggerRef={triggerRef}
      icon={<ProjectIcon {...icon} name={project.name} className="size-8" />}
      actions={
        <ProjectGroupActions
          name={project.name}
          identity={project.identity}
          groupKey={row.groupKey}
          pinned={pinned}
          folder={row.folder}
          folders={row.folders}
          members={group}
          isHovered={hovered}
          triggerRef={triggerRef}
          onLocate={onLocate}
        />
      }
      picker={picker}
    />
  );
}
