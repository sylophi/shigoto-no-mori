import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { SidebarView } from "@shigomori/contracts/schemas";
import {
  DndContext,
  DragOverlay,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useAccountStatus } from "@/hooks/account/useAccount";
import { useReorderProjects } from "@/hooks/projects/useProjects";
import { useClientFlag } from "@/hooks/config/useSidebarMarks";
import {
  useSidebarView,
  useSidebarViewHotkey,
  useSidebarViewSettled,
} from "@/hooks/projects/useSidebarView";
import { useHasLocalHost } from "@/lib/localHost";
import {
  useFanOutErrorToast,
  useUnreachedDevicesToast,
} from "./useFanOutErrorToast";
import { buildSidebarRows } from "@shigomori/ui/views/sidebar/buildSidebarRows.ts";
import { useForestSources } from "./forestSources";
import { setDeviceFilter } from "./deviceFilter";
import {
  ALL_DEVICES,
  DeviceFilterBarView,
} from "@shigomori/ui/views/sidebar/DeviceFilterBarView.tsx";
import { buildInboxRows } from "@shigomori/ui/views/sidebar/inbox/buildInboxRows.ts";
import { useShareInboxOrder } from "./inbox/inboxOrder";
import { NewWorktreeButton } from "./inbox/NewWorktreeButton";
import { useLeaveInboxForPage } from "./inbox/useLeaveInboxForPage";
import { setOpenProject, useOpenProject } from "./openProject";
import { useFolderDragging } from "./ProjectFolder";
import { ProjectDragPreviewView } from "@shigomori/ui/views/sidebar/ProjectDragPreviewView.tsx";
import type { SidebarViewModel } from "@shigomori/ui/views/sidebar/sidebarRow.ts";
import {
  ForestSlotView,
  InboxCreateRowView,
  PinnedRowView,
  SidebarAsideView,
  SidebarEmptyStateView,
  SidebarScrollerView,
  ViewPaneView,
} from "@shigomori/ui/views/sidebar/SidebarFrameView.tsx";
import { SidebarFooter } from "./SidebarFooter";
import { SidebarHeader } from "./SidebarHeader";
import { SidebarToolbar } from "./SidebarToolbar";
import { AddProjectButton } from "./AddProjectButton";
import { useWorktreeSorts } from "@/hooks/sharedSettings/useWorktreeSort";
import { SidebarList } from "./SidebarList";
import { RowContent } from "./RowContent";
import type { RowHandlers } from "./VirtualRow";
import { SidebarTakeoverSlot, useSidebarTakenOver } from "./SidebarTakeover";
import { useForestFolds } from "./useForestFolds";

export function Sidebar({
  footer = true,
  view,
}: {
  footer?: boolean;
  view?: SidebarView;
}) {
  const [arrangeMode, setArrangeMode] = useState(false);
  const takenOver = useSidebarTakenOver();
  // Avoid running the return transition on initial mount.
  const [handedOver, setHandedOver] = useState(false);
  if (takenOver && !handedOver) setHandedOver(true);

  return (
    <SidebarAsideView>
      <SidebarHeader />
      <ForestSlotView takenOver={takenOver} handedOver={handedOver}>
        <Forest
          arrangeMode={arrangeMode}
          onArrange={() => setArrangeMode(true)}
          pinnedView={view}
        />
        {footer && !takenOver && (
          <SidebarFooter
            arrangeMode={arrangeMode}
            onToggleArrange={() => setArrangeMode((v) => !v)}
          />
        )}
      </ForestSlotView>
      <SidebarTakeoverSlot />
    </SidebarAsideView>
  );
}

// react-doctor-disable-next-line react-doctor/prefer-useReducer -- state fields are fully orthogonal UI concerns
function Forest({
  arrangeMode,
  onArrange,
  pinnedView,
}: {
  arrangeMode: boolean;
  onArrange: () => void;
  pinnedView: SidebarView | undefined;
}) {
  const hasLocalHost = useHasLocalHost();
  const { data: status } = useAccountStatus();
  const signedIn = hasLocalHost || status?.signedIn === true;
  const preferredView = useSidebarView();
  const inbox = (pinnedView ?? preferredView) === "inbox";
  const {
    projects,
    loading,
    sortMode,
    groupByOwner,
    items,
    deviceFilter,
    devicesFailed,
    failedListings,
    order,
    mirrors,
    deviceBadges,
    hiddenPrefixes,
    allowAgentWorking,
    groupedPrefixes,
    filter,
    activeFilter,
  } = useForestSources({ arrangeMode, inboxFacts: inbox });
  const markAgentsWaiting = useClientFlag("markAgentsWaiting");
  const viewSettled = useSidebarViewSettled() || pinnedView !== undefined;
  const reorderProjects = useReorderProjects();
  const filing = useFolderDragging();
  const folds = useForestFolds();
  const [activeId, setActiveId] = useState<string | null>(null);
  const takenOver = useSidebarTakenOver();
  useSidebarViewHotkey(!arrangeMode && !takenOver && pinnedView === undefined);

  // Held here so SidebarTakeover unmounting SidebarList does not reset it.
  const foldsOpenedForRef = useRef<string | null>(null);

  const { openKey, onScreenKey } = useOpenProject(items);
  const inline = useClientFlag("inlineWorktrees");
  const worktreeSort = useWorktreeSorts();
  // Track explicit sidebar navigation separately from route-driven changes for
  // transitions.
  const [askedLevel, setAskedLevel] = useState<string | null>();
  const goTo = (groupKey: string | null) => {
    setAskedLevel(groupKey);
    setOpenProject(groupKey);
  };
  const view: SidebarViewModel = inbox
    ? buildInboxRows({
        items,
        deviceFilter,
        mirrors,
        deviceBadges,
        openShelves: folds.inboxShelvesOpen,
        hiddenPrefixes,
        groupedPrefixes,
        shutGroups: folds.shutInboxGroups,
        allowAgentWorking,
        pinWaiting: markAgentsWaiting,
      })
    : buildSidebarRows({
        items,
        deviceFilter,
        openKey,
        inline: inline ? { collapsed: folds.collapsed } : null,
        worktreeSort,
        order,
        openShelves: folds.groupShelvesOpen,
        hiddenPrefixes,
        allowAgentWorking,
        byPrefix: {
          prefixes: groupedPrefixes,
          shut: folds.worktreeGroupShut,
        },
        arrangeMode,
        byOwner: groupByOwner ? { shut: folds.shutOwners } : null,
        shutFolders: folds.shutFolders,
        mirrors,
        deviceBadges,
      });
  const { rows, pinned, level } = view;
  const pageInbox = inbox && pinnedView === undefined;
  useLeaveInboxForPage({
    inbox: pageInbox,
    settled: viewSettled,
    leftOut: view.leftOut,
  });
  useShareInboxOrder(rows, pageInbox);
  const inProject = typeof level === "string";
  useFanOutErrorToast(failedListings);
  useUnreachedDevicesToast(devicesFailed);

  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    // Only persist manual order when the displayed order matches it.
    if (sortMode !== "manual") return;
    if (!over || active.id === over.id) return;
    const draggedId = String(active.id);
    const targetId = String(over.id);
    const oldIndex = projects.findIndex((p) => p.id === draggedId);
    const newIndex = projects.findIndex((p) => p.id === targetId);
    if (oldIndex < 0 || newIndex < 0) return;
    const position: "before" | "after" =
      oldIndex < newIndex ? "after" : "before";
    reorderProjects.mutate({ draggedId, targetId, position });
  };

  const activeProject = activeId
    ? (projects.find((p) => p.id === activeId) ?? null)
    : null;

  const emptyMessage = emptyForestMessage({
    loading,
    narrowedTo: activeFilter?.label,
    empty: rows.length === 0 && pinned === undefined,
    noProjects: projects.length === 0,
    viewMessage: view.emptyMessage,
    failed: failedListings > 0,
    hasLocalHost,
  });

  // Unmount while taken over because a hidden virtualizer measures rows at
  // zero. Queries above stay subscribed so returning costs no refetch.
  if (takenOver) return null;
  if (!signedIn) {
    return (
      <SidebarEmptyStateView message="Sign in to reach this account's devices.">
        <Link
          to="/account"
          className="text-primary underline-offset-2 hover:underline"
        >
          Open Devices
        </Link>
      </SidebarEmptyStateView>
    );
  }

  const handlers: RowHandlers = {
    onToggle: inline ? folds.toggleCollapsed : goTo,
    onToggleFold: folds.onToggleFold,
    arrangeMode,
  };
  const pinnedRow = pinned && (
    <PinnedRowView kind={pinned.kind}>
      <RowContent
        row={pinned}
        {...handlers}
        isHovered={false}
        isCurrentGroup={
          pinned.kind === "project" && pinned.groupKey === onScreenKey
        }
      />
    </PinnedRowView>
  );
  const scroller = (
    <SidebarScrollerView scrollerRef={scrollerRef}>
      <SidebarList
        rows={rows}
        revealKey={view.revealKey}
        openFold={folds.openFold}
        foldsOpenedForRef={foldsOpenedForRef}
        scrollerRef={scrollerRef}
        // Wait until loaded so the initial level does not animate as a
        // navigation.
        level={loading ? undefined : level}
        asked={askedLevel === level}
        handlers={handlers}
        currentGroupKey={onScreenKey}
      />
      <SidebarEmptyStateView message={emptyMessage} />
    </SidebarScrollerView>
  );

  return (
    <>
      {!arrangeMode && (
        <DeviceFilterBarView
          choices={filter.choices}
          selectedId={filter.selected?.deviceId ?? ALL_DEVICES}
          onPick={setDeviceFilter}
        />
      )}
      <ViewPaneView inbox={inbox} settled={viewSettled}>
        {arrangeMode ? null : inbox ? (
          <InboxCreateRowView
            button={
              <NewWorktreeButton
                items={items}
                order={order}
                byOwner={groupByOwner}
              />
            }
            addProject={<AddProjectButton outline />}
          />
        ) : (
          <SidebarToolbar
            onArrange={onArrange}
            open={
              inProject
                ? {
                    groupKey: level,
                    sort: worktreeSort(level),
                    onBack: () => goTo(null),
                  }
                : undefined
            }
          />
        )}
        {inbox ? (
          scroller
        ) : (
          <DndContext
            sensors={filing.sensors}
            {...(arrangeMode
              ? {
                  onDragStart: handleDragStart,
                  onDragEnd: handleDragEnd,
                  onDragCancel: () => setActiveId(null),
                }
              : filing.handlers)}
          >
            <SortableContext
              items={items.flatMap((item) =>
                item.device.isThisDevice ? [item.project.id] : [],
              )}
              strategy={verticalListSortingStrategy}
            >
              {pinnedRow}
              {scroller}
            </SortableContext>
            {arrangeMode ? (
              <DragOverlay>
                {activeProject ? (
                  <ProjectDragPreviewView project={activeProject} />
                ) : null}
              </DragOverlay>
            ) : (
              filing.overlay
            )}
          </DndContext>
        )}
      </ViewPaneView>
    </>
  );
}

function emptyForestMessage({
  loading,
  narrowedTo,
  empty,
  noProjects,
  viewMessage,
  failed,
  hasLocalHost,
}: {
  loading: boolean;
  narrowedTo: string | undefined;
  empty: boolean;
  noProjects: boolean;
  viewMessage: string | null;
  failed: boolean;
  hasLocalHost: boolean;
}): string | null {
  if (loading) return null;
  if (narrowedTo !== undefined && empty)
    return `No worktrees on ${narrowedTo}.`;
  if (noProjects && empty) {
    return hasLocalHost
      ? "No projects yet."
      : "No reachable devices with projects yet. Open the Devices page to see this account's devices.";
  }
  return failed ? null : viewMessage;
}
