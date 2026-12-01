import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Pin } from "lucide-react";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";
import { cn } from "../../../lib/utils.ts";

// Same padding and type as ScriptRow, so the grid doesn't shift in or out of
// arranging.
const CELL = "flex items-stretch text-xs";
const HANDLE = "flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5";
const PIN = "flex shrink-0 items-center px-2.5";

interface ArrangeScriptRowProps {
  name: string;
  label: string;
  pinned: boolean;
  onPin: (onRow: boolean) => void;
}

// The picked-up cell stays behind as a dimmed marker. ScriptDragPreviewView
// follows the pointer, since the list's frame clips.
export function ArrangeScriptRowView({
  name,
  label,
  pinned,
  onPin,
}: ArrangeScriptRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: name });
  // A toggle's label stays put and aria-pressed carries the state.
  const pinLabel = `Pin ${name} to the Launch section`;

  return (
    <div
      ref={setNodeRef}
      // Translate, not Transform: cells of different widths would stretch as
      // they shift.
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(CELL, isDragging && "opacity-30")}
    >
      <div
        ref={setActivatorNodeRef}
        className={cn(
          HANDLE,
          "cursor-grab touch-none transition-colors select-none hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
        )}
        aria-label={`Move ${name}`}
        {...attributes}
        {...listeners}
      >
        <ScriptCellContent label={label} />
      </div>
      <button
        type="button"
        onClick={() => onPin(!pinned)}
        aria-label={pinLabel}
        aria-pressed={pinned}
        className={cn(
          PIN,
          "transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
        )}
      >
        <PinIcon pinned={pinned} />
      </button>
    </div>
  );
}

export function ScriptDragPreviewView({
  label,
  pinned,
}: {
  label: string;
  pinned: boolean;
}) {
  return (
    <div
      className={cn(
        CELL,
        "cursor-grabbing rounded-md bg-card shadow-md outline -outline-offset-1 outline-foreground/25",
      )}
    >
      <div className={HANDLE}>
        <ScriptCellContent label={label} />
      </div>
      <span className={PIN}>
        <PinIcon pinned={pinned} />
      </span>
    </div>
  );
}

function PinIcon({ pinned }: { pinned: boolean }) {
  return (
    <Pin
      aria-hidden
      className={cn(
        "size-3",
        pinned ? "fill-current text-foreground" : "text-muted-foreground/60",
      )}
    />
  );
}

function ScriptCellContent({ label }: { label: string }) {
  return (
    <>
      <GripVertical
        aria-hidden
        className="size-3 shrink-0 text-muted-foreground"
      />
      <SimpleTooltip whenTruncated tip={label}>
        <span className="min-w-0 flex-1 truncate font-mono">{label}</span>
      </SimpleTooltip>
    </>
  );
}
