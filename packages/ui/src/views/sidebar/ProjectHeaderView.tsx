import { AlertTriangle, ChevronRight } from "lucide-react";
import type { DraggableSyntheticListeners } from "@dnd-kit/core";
import { cn } from "../../lib/utils.ts";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import type { Project } from "@shigomori/contracts/schemas";
import { PinnedMarkView } from "../shared/PinnedMarkView.tsx";
import { TerrierPawView } from "../shared/TerrierPawView.tsx";

interface ProjectHeaderProps {
  project: Project;
  icon: React.ReactNode;
  badges?: React.ReactNode;
  terrier?: boolean;
  pinned?: boolean;
  // The open project heading the tree: a title with nothing left to open.
  expanded?: boolean;
  folded?: boolean;
  current?: boolean;
  onToggle?: () => void;
  missing?: boolean;
  relocating?: boolean;
  onLocate?: () => void;
  listeners?: DraggableSyntheticListeners;
  onContextMenu?: (event: React.MouseEvent) => void;
  arrangeMode?: boolean;
  // False for a peer's project, whose order isn't this machine's to store.
  reorderable?: boolean;
}

const baseClass =
  "flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs font-medium";

export function ProjectHeaderView({
  project,
  icon,
  badges,
  terrier = false,
  pinned = false,
  expanded,
  folded,
  current,
  onToggle,
  missing,
  relocating,
  onLocate,
  listeners,
  onContextMenu,
  arrangeMode,
  reorderable = true,
}: ProjectHeaderProps) {
  const lead = missing ? (
    <AlertTriangle className="size-3 shrink-0 text-destructive/70" />
  ) : (
    icon
  );
  const name = (
    <span
      className={cn("min-w-0 truncate", missing && "line-through decoration-1")}
    >
      {project.name}
    </span>
  );
  const missingBody = (
    <>
      {lead}
      {name}
      <span className="shrink-0 text-3xs font-medium tracking-normal text-muted-foreground/60 normal-case">
        {relocating ? "locating…" : "missing"}
      </span>
    </>
  );
  const trigger = arrangeMode ? (
    <div
      {...listeners}
      onContextMenu={onContextMenu}
      className={cn(
        baseClass,
        "text-muted-foreground transition-colors",
        reorderable
          ? "cursor-grab hover:bg-accent hover:text-foreground active:cursor-grabbing"
          : "cursor-not-allowed opacity-50",
        missing && "text-muted-foreground/60 hover:text-muted-foreground",
      )}
    >
      {lead}
      {name}
    </div>
  ) : missing ? (
    onLocate === undefined ? (
      <div
        onContextMenu={onContextMenu}
        className={cn(baseClass, "text-muted-foreground/60")}
      >
        {missingBody}
      </div>
    ) : (
      <button
        type="button"
        onClick={onLocate}
        onContextMenu={onContextMenu}
        className={cn(
          baseClass,
          "text-muted-foreground/60 transition-colors hover:bg-accent/60 hover:text-muted-foreground",
        )}
      >
        {missingBody}
      </button>
    )
  ) : expanded ? (
    <div
      onContextMenu={onContextMenu}
      className={cn(baseClass, "font-semibold text-foreground")}
    >
      {lead}
      {name}
      {pinned && <PinnedMarkView />}
      {terrier && <TerrierPawView className="size-3" />}
      {badges}
    </div>
  ) : (
    // An arrow only inline: elsewhere picking a project goes into it, and an
    // arrow would promise it opens in place.
    <button
      type="button"
      {...listeners}
      onClick={onToggle}
      onContextMenu={onContextMenu}
      // doubutsu stripes the row as one pill and has this sit it out.
      data-slot="sidebar-project-pick"
      aria-current={current ? "true" : undefined}
      aria-expanded={folded === undefined ? undefined : !folded}
      className={cn(
        baseClass,
        "transition-colors",
        current && folded !== false
          ? "text-accent-foreground"
          : folded === undefined
            ? "text-muted-foreground group-hover/project:text-foreground"
            : "text-foreground",
        folded !== undefined && "font-semibold",
      )}
    >
      {folded !== undefined && (
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 shrink-0 transition-transform",
            !folded && "rotate-90",
          )}
        />
      )}
      {lead}
      {name}
      {pinned && <PinnedMarkView />}
      {terrier && <TerrierPawView className="size-3" />}
      {badges}
    </button>
  );

  return (
    <SimpleTooltip whenTruncated tip={project.name}>
      {trigger}
    </SimpleTooltip>
  );
}
