import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { AlertTriangle, GitPullRequest } from "lucide-react";
import { warmOnRest } from "../../lib/pointerIntent.ts";
import type { DraggableSyntheticListeners } from "@dnd-kit/core";
import { PageHeaderView } from "../shared/PageHeaderView.tsx";
import { PAGE_BODY } from "../shared/PageShellView.tsx";
import { PinnedMarkView } from "../shared/PinnedMarkView.tsx";
import { SectionHeading } from "../../primitives/section-heading.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { pluralize } from "@shigomori/contracts/words";
import { RelativeDate } from "../../primitives/relative-date.tsx";
import { cn } from "../../lib/utils.ts";
import type { Project } from "@shigomori/contracts/schemas";
import { DeviceBadgeClusterView } from "../sidebar/DeviceBadgeView.tsx";
import { StatusPillView } from "../sidebar/StatusPillView.tsx";
import type { ProjectListRow, ProjectSection } from "../sidebar/sidebarRow.ts";
import type { PaletteEntry } from "../palette/paletteEntries.ts";
import { FolderIconView } from "../shared/ProjectIconView.tsx";

export interface GroupWork {
  lead: PaletteEntry | undefined;
  project: Project;
  deviceId: string;
  lastActivity: number;
  openPullRequests: number;
}

export function ProjectGridView({
  grid,
  empty,
}: {
  grid: ReactNode | null;
  empty: string | null;
}) {
  return (
    <div className="flex h-full flex-col">
      <PageHeaderView title="Projects" watermark="森" />
      <div className={PAGE_BODY}>
        {grid ??
          (empty !== null && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {empty}
            </p>
          ))}
      </div>
    </div>
  );
}

// In spacing steps (w-60), so it grows with the phone layout's scale.
const TILE_MIN_STEPS = 60;
// The grid's gap-x-3, which is how a step is read in pixels.
const GAP_STEPS = 3;

export function ProjectGridLayoutView({
  sections,
  tiles,
  folderTargets,
}: {
  sections: readonly ProjectSection[];
  tiles: ReadonlyMap<string, ReactNode>;
  folderTargets?: ReadonlyMap<string, ReactNode>;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);
  useLayoutEffect(() => {
    const el = gridRef.current;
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
  }, []);
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- the keys only move focus between the tiles, which are the controls
    <div
      ref={gridRef}
      onKeyDown={(event) => moveFocus(event, event.currentTarget)}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      className="grid gap-x-3 gap-y-6"
    >
      {sections.map((section) => (
        <section
          key={section.key}
          style={{
            gridColumn:
              section.label === null
                ? "1 / -1"
                : `span ${Math.min(section.rows.length, columns)}`,
          }}
          className="relative grid grid-cols-subgrid content-start gap-y-2"
        >
          {folderTargets?.get(section.key)}
          {section.label !== null && (
            <SimpleTooltip whenTruncated tip={section.label}>
              <SectionHeading className="col-span-full truncate">
                {section.folder !== undefined && (
                  <FolderIconView
                    name={section.folder}
                    className="mr-1.5 inline align-[-0.2em]"
                  />
                )}
                {section.label}
              </SectionHeading>
            </SimpleTooltip>
          )}
          <div className="col-span-full grid grid-cols-subgrid gap-y-3">
            {section.rows.map((row) => tiles.get(row.key))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function FolderSectionTargetView({
  dropRef,
  dropping,
}: {
  dropRef: (node: HTMLElement | null) => void;
  dropping: boolean;
}) {
  return (
    <div
      ref={dropRef}
      aria-hidden
      className={cn(
        // Expand by half the section gap so adjacent targets meet without
        // overlapping.
        "pointer-events-none absolute -inset-1.5 rounded-xl transition-colors",
        dropping && "bg-primary/15",
      )}
    />
  );
}

export function ProjectTileView({
  row,
  work,
  showBadges,
  description,
  missing,
  relocating,
  onLocate,
  unlisted,
  onOpen,
  warm,
  onHover,
  triggerRef,
  icon,
  actions,
  picker,
  drag,
}: {
  row: ProjectListRow;
  work: GroupWork | undefined;
  showBadges: boolean;
  description: string | null | undefined;
  missing: boolean;
  relocating: boolean;
  onLocate: (() => void) | undefined;
  unlisted: boolean;
  onOpen: () => void;
  warm?: () => void;
  onHover: (hovered: boolean) => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  icon: ReactNode;
  actions: ReactNode;
  picker: ReactNode;
  drag?: {
    setNodeRef: (node: HTMLElement | null) => void;
    listeners: DraggableSyntheticListeners;
    isDragging: boolean;
    dropping: boolean;
  };
}) {
  const { project, members, branches, pinned } = row;
  const descriptionId = useId();
  const lead = work?.lead;
  const worktrees =
    branches !== undefined && branches > 0
      ? pluralize(branches, "worktree")
      : null;
  const active = work !== undefined && work.lastActivity > 0;
  return (
    <div
      ref={drag?.setNodeRef}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      onContextMenu={(event) => {
        if (triggerRef.current === null) return;
        event.preventDefault();
        triggerRef.current.click();
      }}
      className={cn(
        "relative rounded-lg border border-border bg-card transition-colors",
        (!missing || onLocate !== undefined) &&
          "hover:bg-accent/60 has-[[aria-expanded=true]]:bg-accent/60",
        drag?.dropping && "bg-primary/15 hover:bg-primary/15",
        drag?.isDragging && "opacity-50",
      )}
    >
      <button
        type="button"
        {...drag?.listeners}
        {...warmOnRest(missing ? undefined : warm)}
        data-project-tile
        disabled={missing ? onLocate === undefined : unlisted}
        onClick={missing ? onLocate : onOpen}
        aria-label={
          missing
            ? `${project.name}, locate`
            : lead
              ? `${project.name}, open ${lead.worktree.rebasing ?? lead.worktree.branch}`
              : `${project.name}, new worktree`
        }
        aria-describedby={!missing && description ? descriptionId : undefined}
        className="flex w-full flex-col gap-2.5 rounded-lg p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          {missing ? (
            <AlertTriangle className="size-8 shrink-0 p-1.5 text-destructive/70" />
          ) : (
            icon
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            {/* Reserve space for the top-right actions overlay. */}
            <span className="flex min-w-0 items-center gap-1.5 pr-12">
              <SimpleTooltip whenTruncated tip={project.name}>
                <span
                  className={cn(
                    "min-w-0 truncate text-sm font-medium",
                    missing && "text-muted-foreground line-through",
                  )}
                >
                  {project.name}
                </span>
              </SimpleTooltip>
              {pinned && <PinnedMarkView />}
              {showBadges && <DeviceBadgeClusterView members={members} />}
            </span>
            {/* Fixed two-line height keeps stats aligned across tiles regardless of description length. */}
            <SimpleTooltip whenTruncated tip={missing ? null : description}>
              <span
                id={descriptionId}
                className="line-clamp-2 min-h-[2lh] min-w-0 text-2xs text-muted-foreground"
              >
                {missing
                  ? relocating
                    ? "Locating…"
                    : "Missing on disk"
                  : description}
              </span>
            </SimpleTooltip>
          </span>
        </span>
        <span className="flex h-4 items-center gap-2 text-3xs text-muted-foreground tabular-nums">
          {(worktrees !== null || active) && (
            <span>
              {worktrees}
              {worktrees !== null && active && ", active "}
              {worktrees === null && active && "Active "}
              {active && <RelativeDate date={work.lastActivity} />}
            </span>
          )}
          {work !== undefined && work.openPullRequests > 0 && (
            <StatusPillView
              icon={GitPullRequest}
              tone="emerald"
              tip={pluralize(work.openPullRequests, "open pull request")}
              aria-label={pluralize(work.openPullRequests, "open pull request")}
            >
              {work.openPullRequests}
            </StatusPillView>
          )}
        </span>
      </button>
      {/* Keep actions on missing projects so Remove stays accessible. */}
      <div className="absolute top-2 right-2 flex items-center gap-0.5">
        {actions}
      </div>
      {picker}
    </div>
  );
}

function moveFocus(event: KeyboardEvent, root: HTMLElement) {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 0, ArrowDown: 0 }[
    event.key
  ];
  if (step === undefined) return;
  const tiles = [
    ...root.querySelectorAll<HTMLButtonElement>(
      "button[data-project-tile]:not(:disabled)",
    ),
  ];
  const from = tiles.indexOf(
    root.ownerDocument.activeElement as HTMLButtonElement,
  );
  const current = tiles[from];
  if (!current) return;
  event.preventDefault();
  if (step !== 0) {
    tiles[from + step]?.focus();
    return;
  }
  const boxes = tiles.map((tile) => ({
    tile,
    box: tile.getBoundingClientRect(),
  }));
  const here = current.getBoundingClientRect();
  const down = event.key === "ArrowDown";
  const target = boxes
    .filter(({ box }) =>
      down ? box.top > here.bottom - 1 : box.bottom < here.top + 1,
    )
    .toSorted(
      (a, b) =>
        Math.abs(a.box.top - here.top) - Math.abs(b.box.top - here.top) ||
        Math.abs(a.box.left - here.left) - Math.abs(b.box.left - here.left),
    )[0];
  target?.tile.focus();
}
