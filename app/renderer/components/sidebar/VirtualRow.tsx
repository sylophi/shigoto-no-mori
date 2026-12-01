import type { Dispatch, SetStateAction } from "react";
import { RowContent } from "./RowContent";
import type {
  GroupShelf,
  InboxShelf,
  SidebarRow,
} from "@shigomori/ui/views/sidebar/sidebarRow.ts";
import { VirtualRowView } from "@shigomori/ui/views/sidebar/SidebarRowsView.tsx";

export interface RowHandlers {
  onToggle: (groupKey: string) => void;
  onToggleShelved: (groupKey: string, shelf: GroupShelf) => void;
  onToggleShelf: (shelf: InboxShelf) => void;
  onToggleOwner: (ownerKey: string) => void;
  onToggleFolder: (foldKey: string) => void;
  onToggleWorktreeGroup: (groupKey: string, prefix: string) => void;
  onToggleInboxGroup: (prefix: string) => void;
  currentGroupKey: string | undefined;
  arrangeMode: boolean;
}

interface VirtualRowProps {
  row: SidebarRow;
  index: number;
  start: number;
  measureRef: (node: Element | null) => void;
  hoveredProjectId: string | null;
  setHoveredProjectId: Dispatch<SetStateAction<string | null>>;
  handlers: RowHandlers;
}

export function VirtualRow({
  row,
  index,
  start,
  measureRef,
  hoveredProjectId,
  setHoveredProjectId,
  handlers,
}: VirtualRowProps) {
  const rowProjectId = projectIdForRow(row);
  return (
    <VirtualRowView
      row={row}
      index={index}
      start={start}
      measureRef={measureRef}
      onHover={() => setHoveredProjectId(rowProjectId)}
      onLeave={() =>
        setHoveredProjectId((cur) => (cur === rowProjectId ? null : cur))
      }
    >
      <RowContent
        row={row}
        {...handlers}
        isHovered={hoveredProjectId === rowProjectId}
      />
    </VirtualRowView>
  );
}

// The inbox's rows hover in CSS and report to nobody, rather than re-rendering
// the sidebar on every row the cursor crosses.
function projectIdForRow(row: SidebarRow): string | null {
  if (row.kind === "project") return row.groupId;
  if (
    row.kind === "inbox-worktree" ||
    row.kind === "inbox-shelf" ||
    row.kind === "inbox-group" ||
    row.kind === "owner-header" ||
    row.kind === "project-folder"
  )
    return null;
  return row.groupId;
}
