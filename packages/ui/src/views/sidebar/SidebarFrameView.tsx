import { useState, type ReactNode, type Ref } from "react";
import { cn } from "../../lib/utils.ts";
import { ARRIVE_FROM } from "./sidebarChrome.ts";
import { ROW_LAYOUT, type SidebarRow } from "./sidebarRow.ts";

export function SidebarAsideView({ children }: { children: ReactNode }) {
  return (
    <aside data-doubutsu-zone="sidebar" className="flex h-full flex-col">
      {children}
    </aside>
  );
}

// Hidden rather than unmounted while a page holds the sidebar, so the
// forest keeps its place for the way back.
export function ForestSlotView({
  takenOver,
  handedOver,
  children,
}: {
  takenOver: boolean;
  handedOver: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={
        takenOver
          ? "hidden"
          : cn("flex min-h-0 flex-1 flex-col", handedOver && ARRIVE_FROM.left)
      }
    >
      {children}
    </div>
  );
}

// Flips only once the view is settled, so the saved view replacing the
// default after the first paint is no flip.
export function ViewPaneView({
  inbox,
  settled,
  children,
}: {
  inbox: boolean;
  settled: boolean;
  children: ReactNode;
}) {
  const [shown, setShown] = useState({
    inbox: settled ? inbox : null,
    flipped: false,
  });
  if (settled && shown.inbox !== inbox) {
    setShown({ inbox, flipped: shown.inbox !== null });
  }
  return (
    <div
      // Remounted per view so a flip plays.
      key={inbox ? "inbox" : "projects"}
      className={cn(
        "flex min-h-0 flex-1 flex-col",
        shown.flipped && ARRIVE_FROM[inbox ? "left" : "right"],
      )}
    >
      {children}
    </div>
  );
}

// doubutsu pulls it into its banner card, hence the slot.
export function InboxCreateRowView({
  button,
  addProject,
}: {
  button: ReactNode;
  addProject: ReactNode;
}) {
  return (
    <div
      data-slot="sidebar-inbox-create"
      className="flex items-center gap-1 px-2 pb-1.5"
    >
      <div className="min-w-0 flex-1">{button}</div>
      {addProject}
    </div>
  );
}

// The gap under it keeps rows scrolling up from being cut off flush
// against the name.
export function PinnedRowView({
  kind,
  children,
}: {
  kind: SidebarRow["kind"];
  children: ReactNode;
}) {
  return (
    <div data-slot="sidebar-row" className={cn(ROW_LAYOUT[kind], "pb-1")}>
      {children}
    </div>
  );
}

export function SidebarScrollerView({
  scrollerRef,
  children,
}: {
  scrollerRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div
      ref={scrollerRef}
      data-slot="sidebar-scroller"
      className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
    >
      {children}
    </div>
  );
}

export function SidebarEmptyStateView({
  message,
  children,
}: {
  message: string | null;
  children?: ReactNode;
}) {
  if (!message) return null;
  return (
    <div className="flex flex-col items-center gap-2 px-3 py-6 text-center text-xs text-muted-foreground">
      {message}
      {children}
    </div>
  );
}
