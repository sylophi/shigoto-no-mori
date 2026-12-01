import { noMatch } from "@shigomori/contracts/words";
import { useState, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { Check, ChevronRight, Search } from "lucide-react";
import { Input } from "../../../primitives/input.tsx";
import { rankByScore } from "../../../lib/fuzzyMatch.ts";
import { cn } from "../../../lib/utils.ts";
import type {
  PackageScriptSortMode,
  ScriptGroup,
} from "@shigomori/contracts/schemas";
import {
  ArrangeScriptRowView,
  ScriptDragPreviewView,
} from "./ArrangeScriptRowView.tsx";
import { ScriptListView } from "./ScriptListView.tsx";
import type { SortableEntry } from "./sortPackageScripts.ts";
import { SortMenuView } from "../SortMenuView.tsx";

export function PackageScriptsView({
  sortMode,
  sorted,
  groups,
  launchRow,
  canCommand,
  onSort,
  onArrange,
  onReorder,
  onPin,
  renderRow,
}: {
  sortMode: PackageScriptSortMode;
  sorted: readonly SortableEntry[];
  groups: readonly ScriptGroup[];
  launchRow: readonly string[];
  canCommand: boolean;
  onSort: (mode: PackageScriptSortMode) => void;
  onArrange: (names: readonly string[]) => void;
  onReorder: (names: readonly string[]) => void;
  onPin: (name: string, onRow: boolean) => void;
  renderRow: (entry: SortableEntry, label: string) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [arrangeRequested, setArrangeRequested] = useState(false);
  const names = sorted.map((e) => e.name);
  // Drop out of arrange mode if switching to "manual" failed or another device
  // changed the sort.
  const arranging = canCommand && arrangeRequested && sortMode === "manual";
  const filtered = groups.map((group) => ({
    group,
    entries: rankByScore(
      query,
      sorted.filter((e) => Object.hasOwn(group.labels, e.name)),
      (e) => [labelOf(group, e.name), e.name],
    ),
  }));

  const startArranging = () => {
    onArrange(names);
    setQuery("");
    setArrangeRequested(true);
  };

  const arrangeGroup = (arranged: readonly string[]) => {
    const inGroup = new Set(arranged);
    const queue = [...arranged];
    onReorder(
      names.map((name) => (inGroup.has(name) ? (queue.shift() ?? name) : name)),
    );
  };

  return (
    <div className="space-y-3">
      {arranging ? (
        <div className="flex items-start gap-3 text-xs">
          <p className="flex-1 px-1 text-muted-foreground/70">
            Drag scripts into the order you want. Pin the ones the Launch
            section should show, or none to show as many as fit on a line.
          </p>
          <button
            type="button"
            onClick={() => setArrangeRequested(false)}
            className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-foreground transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <Check aria-hidden className="size-3" />
            <span>Done</span>
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-xs">
          <div className="relative flex-1">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground/60"
            />
            <Input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search scripts…"
              className="w-full py-1 pr-2.5 pl-7 text-xs"
            />
          </div>
          {canCommand && (
            <SortMenuView
              value={sortMode}
              onChange={(mode) => {
                // Clear arrangeRequested so choosing "manual" later doesn't
                // re-enter arrange mode.
                setArrangeRequested(false);
                onSort(mode);
              }}
              onArrange={startArranging}
            />
          )}
        </div>
      )}

      {/* Keep empty groups mounted so each folder's expanded state survives search. */}
      {filtered.every(({ entries }) => entries.length === 0) && (
        <p className="p-1 text-xs text-muted-foreground/70">
          {noMatch("scripts")}
        </p>
      )}
      {filtered.map(({ group, entries }) => (
        <FileScriptsView
          key={group.file}
          group={group}
          entries={entries}
          launchRow={launchRow}
          arranging={arranging}
          onArrange={arrangeGroup}
          onPin={onPin}
          renderRow={renderRow}
        />
      ))}
    </div>
  );
}

function FileScriptsView({
  group,
  entries,
  launchRow,
  arranging,
  onArrange,
  onPin,
  renderRow,
}: {
  group: ScriptGroup;
  entries: readonly SortableEntry[];
  launchRow: readonly string[];
  arranging: boolean;
  onArrange: (arranged: readonly string[]) => void;
  onPin: (name: string, onRow: boolean) => void;
  renderRow: (entry: SortableEntry, label: string) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(true);
  const [dragging, setDragging] = useState<string | null>(null);
  const pinnedOf = (name: string) => launchRow.includes(name);
  const names = entries.map((e) => e.name);

  // distance: 5 lets a quick click focus a cell without picking it up.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    if (!over || active.id === over.id) return;
    const from = names.indexOf(String(active.id));
    const to = names.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    onArrange(arrayMove(names, from, to));
  };

  if (entries.length === 0) return null;

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="group -mx-1 flex w-full min-w-0 items-center gap-1.5 rounded-md px-1 text-left text-xs transition-colors hover:bg-accent/60"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 text-muted-foreground/60 transition-transform group-hover:text-muted-foreground",
            expanded && "rotate-90",
          )}
        />
        <span className="font-mono text-muted-foreground group-hover:text-foreground">
          {group.file}
        </span>
      </button>

      {expanded &&
        (arranging ? (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={({ active }: DragStartEvent) =>
              setDragging(String(active.id))
            }
            onDragEnd={handleDragEnd}
            onDragCancel={() => setDragging(null)}
          >
            <SortableContext items={names} strategy={rectSortingStrategy}>
              <ScriptListView>
                {names.map((name) => (
                  <ArrangeScriptRowView
                    key={name}
                    name={name}
                    label={labelOf(group, name)}
                    pinned={pinnedOf(name)}
                    onPin={(onRow) => onPin(name, onRow)}
                  />
                ))}
              </ScriptListView>
            </SortableContext>
            <DragOverlay>
              {dragging !== null && (
                <ScriptDragPreviewView
                  label={labelOf(group, dragging)}
                  pinned={pinnedOf(dragging)}
                />
              )}
            </DragOverlay>
          </DndContext>
        ) : (
          <ScriptListView>
            {entries.map((entry) =>
              renderRow(entry, labelOf(group, entry.name)),
            )}
          </ScriptListView>
        ))}
    </div>
  );
}

function labelOf(group: ScriptGroup, name: string): string {
  const label = Object.hasOwn(group.labels, name)
    ? group.labels[name]
    : undefined;
  return label ?? name;
}
