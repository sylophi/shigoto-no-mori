import type { ReactNode } from "react";
import type { DraggableAttributes } from "@dnd-kit/core";
import { pluralize } from "@shigomori/contracts/words";
import { cn } from "../../lib/utils.ts";

export function ProjectRowView({
  // Taken apart here: a ref read off the object would make the compiler
  // take every read of it for a ref's.
  sortable: { setNodeRef, style, attributes, isDragging },
  arrangeMode,
  pickable,
  dropping = false,
  current,
  folded,
  branches,
  isHovered,
  header,
  actions,
  picker,
}: {
  sortable: {
    setNodeRef?: (node: HTMLElement | null) => void;
    style?: React.CSSProperties;
    attributes?: DraggableAttributes;
    isDragging?: boolean;
  };
  arrangeMode: boolean;
  pickable: boolean;
  dropping?: boolean;
  current: boolean;
  folded: boolean | undefined;
  branches: number | undefined;
  isHovered: boolean;
  header: ReactNode;
  actions?: ReactNode;
  picker?: ReactNode;
}) {
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn("relative rounded-md", isDragging && "opacity-0")}
      // Outside arrange mode the sortable is off, and its aria-disabled would
      // give a plain row the not-allowed cursor and a tab stop.
      {...(arrangeMode ? attributes : undefined)}
    >
      <div
        // The click target is only the name's button, but the slot has
        // doubutsu stripe the whole row.
        data-slot={pickable ? "sidebar-project-row" : undefined}
        className={cn(
          "group/project relative flex items-center gap-0.5 rounded-md py-0.5",
          pickable &&
            (current && folded !== false ? "bg-accent" : "hover:bg-accent/60"),
          dropping && "bg-primary/15 hover:bg-primary/15",
        )}
      >
        {header}
        {!arrangeMode && branches !== undefined && branches > 0 && (
          // Gives way to the `+` and `…` so the line has one right edge. A
          // phone shows the actions at rest, so there it takes its own place.
          <span
            aria-label={pluralize(branches, "worktree")}
            className={cn(
              "pointer-events-none absolute right-2 text-3xs text-muted-foreground tabular-nums transition-opacity phone:static phone:px-1",
              // The actions also come up for an open menu and for
              // keyboard focus, with no hover to go by.
              "group-has-[[data-icon-button]:focus-visible]/project:opacity-0 group-has-[[data-icon-button][aria-expanded=true]]/project:opacity-0",
              isHovered && "opacity-0 phone:opacity-100",
            )}
          >
            {branches}
          </span>
        )}
        {!arrangeMode && actions}
      </div>
      {picker}
    </div>
  );
}
