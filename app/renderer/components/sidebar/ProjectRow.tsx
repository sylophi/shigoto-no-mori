import { useRef } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS, useCombinedRefs } from "@dnd-kit/utilities";
import type { Project } from "@shigomori/contracts/schemas";
import { ProjectIcon } from "@/components/shared/ProjectIcon";
import { useSidebarMarks } from "@/hooks/config/useSidebarMarks";
import {
  DeviceBadgeClusterView,
  type SidebarDeviceBadge,
} from "@shigomori/ui/views/sidebar/DeviceBadgeView.tsx";
import { useLocateProject } from "./LocateProjectPicker";
import { useFolderDrag } from "./ProjectFolder";
import { ProjectGroupActions, useProjectGroup } from "./ProjectGroupActions";
import { ProjectHeaderView } from "@shigomori/ui/views/sidebar/ProjectHeaderView.tsx";
import { ProjectRowView } from "@shigomori/ui/views/sidebar/ProjectRowView.tsx";
import type { RemoteProjectMember } from "@shigomori/ui/views/sidebar/sidebarRow.ts";

interface ProjectRowProps {
  project: Project;
  local: boolean;
  groupId: string;
  groupKey: string;
  pinned: boolean;
  folder: string | null;
  folders: readonly string[];
  section: string;
  expanded: boolean;
  folded: boolean | undefined;
  current: boolean;
  branches: number | undefined;
  devices: readonly SidebarDeviceBadge[];
  members: readonly RemoteProjectMember[];
  onToggle: () => void;
  arrangeMode: boolean;
  isHovered: boolean;
}

export function ProjectRow({
  project,
  local,
  groupId,
  groupKey,
  pinned,
  folder,
  folders,
  section,
  expanded,
  folded,
  current,
  branches,
  devices,
  members,
  onToggle,
  arrangeMode,
  isHovered,
}: ProjectRowProps) {
  const reorderable = arrangeMode && local;
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: groupId,
    // Disable droppable outside arrangeMode so it does not intercept
    // folder-filing drops.
    disabled: { draggable: !reorderable, droppable: !arrangeMode },
  });
  const sortableStyle = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const marks = useSidebarMarks();
  const missing = project.pathExists === false;
  const filing = useFolderDrag({
    id: groupId,
    project,
    item: { section, groupKey, folder },
    disabled: arrangeMode || pinned || expanded,
  });
  const nodeRef = useCombinedRefs(setNodeRef, filing.setNodeRef);
  const pickable = !arrangeMode && !expanded && !missing && !filing.isDragging;
  const { group, icon } = useProjectGroup({ project, local, members });
  const { relocating, onLocate, picker } = useLocateProject(group, missing);
  const terrierInGroup =
    (expanded || folded === false) &&
    group.some((member) => member.project.source === "terrier");
  // Synthesize a click on the trigger to reuse base-ui's open flow without
  // stray-pointer issues.
  const triggerRef = useRef<HTMLButtonElement>(null);

  const onHeaderContextMenu = (event: React.MouseEvent) => {
    if (triggerRef.current === null) return;
    event.preventDefault();
    triggerRef.current.click();
  };

  return (
    <ProjectRowView
      sortable={{
        setNodeRef: nodeRef,
        style: sortableStyle,
        attributes,
        isDragging,
      }}
      arrangeMode={arrangeMode}
      pickable={pickable}
      dropping={filing.dropping}
      current={current}
      folded={folded}
      branches={branches}
      isHovered={isHovered}
      header={
        <ProjectHeaderView
          project={project}
          icon={<ProjectIcon {...icon} name={project.name} />}
          badges={
            marks.projectDevices && <DeviceBadgeClusterView devices={devices} />
          }
          terrier={marks.terrier && terrierInGroup}
          pinned={pinned}
          missing={missing}
          relocating={relocating}
          onLocate={arrangeMode ? undefined : onLocate}
          expanded={expanded}
          folded={folded}
          current={current}
          onToggle={onToggle}
          listeners={arrangeMode ? listeners : filing.listeners}
          onContextMenu={onHeaderContextMenu}
          arrangeMode={arrangeMode}
          reorderable={reorderable}
        />
      }
      actions={
        <ProjectGroupActions
          name={project.name}
          identity={project.identity}
          groupKey={groupKey}
          pinned={pinned}
          folder={folder}
          folders={folders}
          members={group}
          isHovered={isHovered || expanded}
          triggerRef={triggerRef}
          onLocate={onLocate}
          sortsWorktrees={folded !== undefined}
        />
      }
      picker={picker}
    />
  );
}
