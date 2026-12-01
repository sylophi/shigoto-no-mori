import type { ReactNode, Ref } from "react";
import { Skeleton } from "../../primitives/skeleton.tsx";
import { cn } from "../../lib/utils.ts";
import { ARRIVE_FROM } from "./sidebarChrome.ts";
import { ROW_LAYOUT, type SidebarRow } from "./sidebarRow.ts";

export function SidebarListView({
  listRef,
  height,
  arriveFrom,
  children,
}: {
  listRef?: Ref<HTMLDivElement>;
  height?: number;
  arriveFrom?: "left" | "right";
  children: ReactNode;
}) {
  return (
    <div
      ref={listRef}
      className={cn("relative", arriveFrom && ARRIVE_FROM[arriveFrom])}
      style={height === undefined ? undefined : { height: `${height}px` }}
    >
      {children}
    </div>
  );
}

export function VirtualRowView({
  row,
  index,
  start,
  measureRef,
  onHover,
  onLeave,
  children,
}: {
  row: SidebarRow;
  index: number;
  // Unset, the row sits in the flow.
  start?: number;
  measureRef?: (node: Element | null) => void;
  onHover?: () => void;
  onLeave?: () => void;
  children: ReactNode;
}) {
  return (
    <div
      data-index={index}
      data-slot="sidebar-row"
      ref={measureRef}
      className={cn(
        start !== undefined && "absolute top-0 left-0 w-full",
        ROW_LAYOUT[row.kind],
        row.kind === "project" && row.pinnedEnd && "pb-3",
        row.kind === "project" && row.folded !== undefined && "pt-1",
        row.nested && "pl-7",
      )}
      style={
        start === undefined
          ? undefined
          : { transform: `translateY(${start}px)` }
      }
      onMouseEnter={onHover}
      onMouseLeave={onLeave}
    >
      {children}
    </div>
  );
}

export function WorktreesLoadingView() {
  return (
    <div className="space-y-1 px-2 py-1.5" aria-label="Loading worktrees">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-4 w-24" />
    </div>
  );
}

export function WorktreesErrorView() {
  return (
    <div className="px-2 py-1 text-xs text-muted-foreground">
      Couldn't load worktrees.
    </div>
  );
}
