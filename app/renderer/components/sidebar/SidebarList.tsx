import { useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import { useMatch } from "@tanstack/react-router";
import { WORKTREE_DETAIL_ROUTE_ID } from "@/lib/routePaths";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  useEffectEvent,
} from "react";
import {
  rowSizeHint,
  type SidebarRow,
  type SidebarViewModel,
} from "@shigomori/ui/views/sidebar/sidebarRow.ts";
import { projectIdForRow, VirtualRow, type RowHandlers } from "./VirtualRow";
import { SidebarListView } from "@shigomori/ui/views/sidebar/SidebarRowsView.tsx";
import { isPhoneLayout } from "@/hooks/ui/useViewport";
import { useHasLocalHost } from "@/lib/localHost";
import { useWindowRoot } from "@/lib/themeRoot";

interface SidebarListProps {
  rows: SidebarRow[];
  revealKey: SidebarViewModel["revealKey"];
  openFold: (row: SidebarRow) => boolean;
  foldsOpenedForRef: RefObject<string | null>;
  scrollerRef: RefObject<HTMLDivElement | null>;
  handlers: RowHandlers;
  currentGroupKey: string | undefined;
  level: Level;
  asked: boolean;
}

type Level = SidebarViewModel["level"];

// Isolated here because useVirtualizer opts out of React Compiler memoization
// and re-renders on scroll.
export function SidebarList({
  rows,
  revealKey,
  openFold,
  foldsOpenedForRef,
  scrollerRef,
  handlers,
  currentGroupKey,
  level,
  asked,
}: SidebarListProps) {
  // Held here rather than Sidebar so hover only repaints rows.
  const [hoveredProjectId, setHoveredProjectId] = useState<string | null>(null);
  const root = useWindowRoot();
  const hasLocalHost = useHasLocalHost();

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollerRef.current,
    estimateSize: (index) =>
      rowSizeHint(
        rows[index]?.kind ?? "worktree",
        isPhoneLayout(root, hasLocalHost),
      ),
    overscan: 12,
    getItemKey: (index) => rows[index]?.key ?? index,
  });

  // Ancestor scrollerRef attaches after child layout effects, so the first
  // render sees null. Force one post-commit render so a warm cache (like phone
  // tab switches) lays out rows.
  const [, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [shown, setShown] = useState<{ level: Level; left?: Level }>({
    level,
  });
  if (shown.level !== level) setShown({ level, left: shown.level });
  const moved = shown.left !== undefined && level !== undefined;
  // Runs before the selection reveal below so external navigation takes
  // precedence.
  const startOver = useEffectEvent(() => {
    if (!moved) return;
    if (level !== null) {
      scrollerRef.current?.scrollTo({ top: 0 });
      return;
    }
    const index = rows.findIndex(
      (row) => row.kind === "project" && row.groupKey === shown.left,
    );
    if (index >= 0) virtualizer.scrollToIndex(index, { align: "auto" });
  });
  useEffect(() => {
    startOver();
  }, [level]);

  const items = virtualizer.getVirtualItems();
  const listRef = useRef<HTMLDivElement>(null);
  useSlideOnReorder(listRef, rows, items, handlers.arrangeMode);

  // Retries every render until async rows load, then stops so the user can
  // scroll freely.
  const open = useMatch({
    from: WORKTREE_DETAIL_ROUTE_ID,
    shouldThrow: false,
    select: (match) => match.params,
  });
  const lastRevealedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      lastRevealedRef.current = null;
      return;
    }
    const { deviceId, projectId, worktreeId } = open;
    const revealed = `${deviceId}:${worktreeId}`;
    if (lastRevealedRef.current === revealed) return;
    const key = revealKey(projectId, worktreeId, deviceId);
    if (!key) return;
    const index = rows.findIndex((r) => r.key === key);
    const row = rows[index];
    if (!row) return;
    // Open a shut shelf once per worktree, then scroll on the next render when
    // its row appears.
    if (foldsOpenedForRef.current !== revealed && openFold(row)) return;
    lastRevealedRef.current = revealed;
    foldsOpenedForRef.current = revealed;
    virtualizer.scrollToIndex(index, { align: "auto" });
  });

  return (
    <SidebarListView
      listRef={listRef}
      // Remount per level so the arrival animation replays.
      key={
        level === undefined ? "flat" : level === null ? "list" : `in:${level}`
      }
      arriveFrom={
        moved && asked ? (level === null ? "left" : "right") : undefined
      }
      height={virtualizer.getTotalSize()}
    >
      {items.map((vi) => {
        const row = rows[vi.index];
        if (!row) return null;
        const rowProjectId = projectIdForRow(row);
        return (
          <VirtualRow
            key={row.key}
            row={row}
            index={vi.index}
            start={vi.start}
            measureRef={virtualizer.measureElement}
            isHovered={hoveredProjectId === rowProjectId}
            isCurrentGroup={
              row.kind === "project" && row.groupKey === currentGroupKey
            }
            setHoveredProjectId={setHoveredProjectId}
            handlers={handlers}
          />
        );
      })}
    </SidebarListView>
  );
}

const MOVE = { duration: 200, easing: "ease-out" } as const;

// FLIP via Web Animations because React DOM reorders cancel CSS transform
// transitions.
function useSlideOnReorder(
  listRef: RefObject<HTMLDivElement | null>,
  rows: SidebarRow[],
  items: VirtualItem[],
  arranging: boolean,
) {
  const placedRef = useRef<{
    list: HTMLDivElement | null;
    keys: string;
    items: VirtualItem[];
  } | null>(null);
  useLayoutEffect(() => {
    const placed = placedRef.current;
    const list = listRef.current;
    const keys = rows.map((row) => row.key).join("\n");
    placedRef.current = { list, keys, items };
    if (
      placed === null ||
      placed.list !== list ||
      placed.keys === keys ||
      placed.keys === "" ||
      arranging ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const starts = new Map(placed.items.map((item) => [item.key, item.start]));
    for (const item of items) {
      const node = list?.querySelector<HTMLElement>(
        `:scope > [data-index="${item.index}"]`,
      );
      if (!node) continue;
      const from = starts.get(item.key);
      if (from === undefined) {
        node.animate({ opacity: [0, 1] }, MOVE);
        continue;
      }
      if (from === item.start) continue;
      const sliding = node.getAnimations().length > 0;
      node.animate(
        {
          transform: [
            sliding
              ? getComputedStyle(node).transform
              : `translateY(${from}px)`,
            `translateY(${item.start}px)`,
          ],
        },
        MOVE,
      );
    }
  }, [listRef, rows, items, arranging]);
}
