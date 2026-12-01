import { useRef, useState, type ReactNode, type Ref } from "react";
import {
  Archive,
  ArrowLeftToLine,
  ArrowRightToLine,
  Check,
  Copy,
  Ellipsis,
  FilePen,
  Minus,
  Search,
  Undo2,
} from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { Checkbox } from "../../primitives/checkbox.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../primitives/context-menu.tsx";
import { DiffStats } from "../../primitives/diff-stats.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../primitives/dropdown-menu.tsx";
import { IconButton } from "../../primitives/icon-button.tsx";
import { ModalShell } from "../../primitives/modal-shell.tsx";
import { DialogFrame } from "../../primitives/dialog.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { noMatch, pluralize } from "@shigomori/contracts/words";
import { cn } from "../../lib/utils.ts";
import { warmOnRest } from "../../lib/pointerIntent.ts";
import { startTickDrag } from "../../lib/tickDrag.ts";
import { getBrowseLeafSegment } from "@shigomori/contracts/projectPaths";
import { changeKey, type ChangedFile } from "@shigomori/contracts/schemas";
import {
  changedFilePaths,
  type DiffChangesControls,
} from "./changesControls.ts";
import { countIncluded, tickedOf, type Ticked } from "./changesPicks.ts";
import type { IndexEntry } from "../../lib/indexEntry.ts";

const FILTER_MIN_FILES = 8;

export function DiffFileIndexView({
  entries,
  query,
  onQueryChange,
  listRef,
  rowWindow,
  activeKey,
  onSelect,
  changes,
  onOpen,
  footer,
  className,
}: {
  entries: IndexEntry[];
  query: string;
  onQueryChange: (query: string) => void;
  listRef?: Ref<HTMLDivElement>;
  rowWindow?: IndexWindow;
  activeKey: string | null;
  onSelect: (key: string) => void;
  changes?: DiffChangesControls;
  onOpen?: (path: string) => void;
  footer?: ReactNode;
  className?: string;
}) {
  const editable = changes && !changes.readOnly ? changes : undefined;
  const bulk = editable && editable.files.length > 0 ? editable : undefined;
  const matches = matchingEntries(entries, query);

  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscard | null>(
    null,
  );
  // Single shared context menu avoids per-row menu state. Keep key while
  // closing so items stay mounted.
  const [menu, setMenu] = useState<{
    key: string | null;
    open: boolean;
  } | null>(null);
  const menuEntry = menu && entries.find((entry) => entry.key === menu.key);
  // Ref avoids a touch long-press releasing into a row click that selects the
  // file.
  const menuOpenRef = useRef(false);
  const selectRow = (key: string) => {
    if (!menuOpenRef.current) onSelect(key);
  };
  const requestDiscard = (key: string) => setPendingDiscard({ key });
  const drawRow = (entry: IndexEntry) => (
    <IndexRow
      key={entry.key}
      entry={entry}
      active={entry.key === activeKey}
      menuOpen={menu?.open === true && menu.key === entry.key}
      onSelect={selectRow}
      onWarm={changes?.onWarm}
      busy={changes?.busy ?? false}
      ticked={
        // Conflicted files are resolved via the menu rather than ticked.
        editable && entry.row && !entry.row.conflicted
          ? tickedOf(editable.picks, entry.row)
          : undefined
      }
      onSetTicked={editable?.onSetTicked}
      onDiscard={editable && requestDiscard}
      onOpen={onOpen}
    />
  );
  const bulkItems = bulk && (
    <ChangesMenuItems changes={bulk} onPick={setPendingDiscard} />
  );

  const emptyNote =
    entries.length > 0 ? (
      <p className="px-2 py-3 text-xs text-muted-foreground">
        {noMatch("files")}
      </p>
    ) : changes ? null : (
      <p className="px-2 py-3 text-xs text-muted-foreground">
        No changed files.
      </p>
    );

  return (
    <div data-slot="diff-index" className={cn("flex flex-col", className)}>
      {(entries.length >= FILTER_MIN_FILES || query) && (
        <div
          data-slot="search-row"
          className="flex items-center gap-1.5 border-b border-border px-2.5 py-1.5"
        >
          <Search
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground/60"
          />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                // Stop Escape from bubbling to route-level handlers when
                // clearing the filter.
                e.stopPropagation();
                onQueryChange("");
              }
            }}
            placeholder="Filter files"
            aria-label="Filter files"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground/70"
          />
        </div>
      )}

      {changes ? (
        <ContextMenu disabled={!bulkItems}>
          <ContextMenuTrigger
            render={
              <div className="flex items-center gap-2 pt-2 pr-2 pb-1 pl-3" />
            }
          >
            {bulk && <SelectAllCheckbox changes={bulk} />}
            <span className="tabular min-h-5 min-w-0 flex-1 truncate text-xs leading-5 text-muted-foreground">
              {describeSelection(changes)}
            </span>
            {bulkItems && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label="Change actions"
                  render={
                    <IconButton
                      size="xs"
                      className="data-popup-open:bg-accent data-popup-open:text-foreground"
                    />
                  }
                >
                  <Ellipsis aria-hidden className="size-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={4}>
                  {bulkItems}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </ContextMenuTrigger>
          {bulkItems && <ContextMenuContent>{bulkItems}</ContextMenuContent>}
        </ContextMenu>
      ) : (
        entries.length > 0 && (
          <p className="tabular pt-2 pr-2 pb-1 pl-3 text-xs leading-5 text-muted-foreground">
            {pluralize(entries.length, "changed file")}
          </p>
        )
      )}

      <ContextMenu
        open={menu?.open ?? false}
        onOpenChange={(open, details) => {
          if (!open) {
            menuOpenRef.current = false;
            setMenu((current) => current && { ...current, open: false });
            return;
          }
          const target = details.event.target;
          const row =
            target instanceof Element ? target.closest("[data-row-key]") : null;
          const key = row?.getAttribute("data-row-key") ?? null;
          if (key || bulkItems) {
            menuOpenRef.current = true;
            setMenu({ key, open: true });
          }
        }}
      >
        <ContextMenuTrigger
          render={
            <div
              ref={listRef}
              onPointerDown={startTickDrag}
              className="min-h-0 flex-1 overflow-y-auto p-1"
            />
          }
        >
          {matches.length === 0 ? (
            emptyNote
          ) : rowWindow ? (
            <div className="relative" style={{ height: rowWindow.height }}>
              {rowWindow.rows.map(({ index, start }) => {
                const entry = matches[index];
                return (
                  entry && (
                    <div
                      key={entry.key}
                      data-index={index}
                      ref={rowWindow.measureRef}
                      className="absolute inset-x-0 top-0"
                      style={{ transform: `translateY(${start}px)` }}
                    >
                      {drawRow(entry)}
                    </div>
                  )
                );
              })}
            </div>
          ) : (
            matches.map(drawRow)
          )}
        </ContextMenuTrigger>
        {menuEntry ? (
          <FileMenu
            entry={menuEntry}
            changes={editable}
            onOpen={onOpen}
            onDiscard={() => setPendingDiscard({ key: menuEntry.key })}
          />
        ) : (
          menu?.key === null &&
          bulkItems && <ContextMenuContent>{bulkItems}</ContextMenuContent>
        )}
      </ContextMenu>

      {query.trim() && matches.length > 0 && (
        <p className="border-t border-border px-2.5 py-1 text-2xs text-muted-foreground">
          {matches.length} of {entries.length} files
        </p>
      )}

      {changes && footer}

      {editable && pendingDiscard && (
        <DiscardConfirmDialog
          label={`Discard ${describeDiscard(pendingDiscard, editable)}?`}
          busy={editable.busy}
          onCancel={() => setPendingDiscard(null)}
          onConfirm={() => {
            const paths = discardPaths(pendingDiscard, editable);
            if (paths.length > 0) editable.onDiscard(paths);
            setPendingDiscard(null);
          }}
        />
      )}
    </div>
  );
}

export interface IndexWindow {
  height: number;
  rows: readonly { index: number; start: number }[];
  measureRef: (node: Element | null) => void;
}

// Plain substring match preserves patch order instead of re-ranking like
// fuzzyMatch.
export function matchingEntries(
  entries: IndexEntry[],
  query: string,
): IndexEntry[] {
  const needle = query.trim().toLowerCase();
  return needle
    ? entries.filter(
        (entry) =>
          entry.path.toLowerCase().includes(needle) ||
          entry.prevPath?.toLowerCase().includes(needle),
      )
    : entries;
}

// Exclude conflicted rows so unchecking select-all doesn't leave a resolved
// conflict unstaged.
function SelectAllCheckbox({ changes }: { changes: DiffChangesControls }) {
  const rows = changes.files.filter((file) => !file.conflicted);
  const total = rows.length;
  const all = rows.filter(
    (file) => tickedOf(changes.picks, file) === "all",
  ).length;
  const some = countIncluded(changes.picks, rows) > 0;
  const checked = total > 0 && all === total;
  return (
    <Checkbox
      checked={checked}
      indeterminate={!checked && some}
      disabled={changes.busy || total === 0}
      onCheckedChange={(next) => changes.onSetTicked(rows, next)}
      aria-label={checked ? "Leave every file out" : "Include every file"}
      className="shrink-0"
    />
  );
}

function describeSelection(changes: DiffChangesControls): string {
  if (changes.loading) return "Loading changes…";
  if (changes.failed) return "Couldn't read the changes";
  const total = changes.files.length;
  if (total === 0) return "No changes";
  const included = countIncluded(changes.picks, changes.files);
  if (included === total) return pluralize(total, "changed file");
  return `${included} of ${pluralize(total, "file")} included`;
}

type PendingDiscard = "unticked" | "all" | { key: string };

function discardFiles(
  pending: PendingDiscard,
  { files, picks }: DiffChangesControls,
): ChangedFile[] {
  if (pending === "all") return [...files];
  if (pending === "unticked") {
    return files.filter((file) => tickedOf(picks, file) === "none");
  }
  return files.filter((file) => changeKey(file) === pending.key);
}

function discardPaths(
  pending: PendingDiscard,
  changes: DiffChangesControls,
): string[] {
  return discardFiles(pending, changes).flatMap(changedFilePaths);
}

function describeDiscard(
  pending: PendingDiscard,
  changes: DiffChangesControls,
): string {
  const picked = discardFiles(pending, changes);
  if (pending === "all") return `all ${pluralize(picked.length, "file")}`;
  if (pending === "unticked") {
    return `the ${pluralize(picked.length, "unticked file")}`;
  }
  const path = picked[0]?.path;
  return path ? `changes to ${path}` : "changes";
}

// Disable when nothing is ticked since "unticked" would duplicate "Discard
// all".
function ChangesMenuItems({
  changes,
  onPick,
}: {
  changes: DiffChangesControls;
  onPick: (pending: PendingDiscard) => void;
}) {
  const unticked = discardFiles("unticked", changes).length;
  const canDiscardUnticked =
    unticked > 0 && unticked < changes.files.length && !changes.busy;
  return (
    <>
      <DropdownMenuItem
        variant="destructive"
        disabled={changes.busy}
        onClick={() => onPick("all")}
      >
        <Undo2 />
        Discard all changes…
      </DropdownMenuItem>
      <DropdownMenuItem
        variant="destructive"
        disabled={!canDiscardUnticked}
        onClick={() => onPick("unticked")}
      >
        <Undo2 />
        Discard unticked files…
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={changes.busy} onClick={changes.onStash}>
        <Archive />
        Stash all changes
      </DropdownMenuItem>
    </>
  );
}

function DiscardConfirmDialog({
  label,
  busy,
  onCancel,
  onConfirm,
}: {
  label: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ModalShell label={label} onClose={onCancel} popoverClassName="max-w-md">
      <DiscardConfirmView
        label={label}
        busy={busy}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    </ModalShell>
  );
}

export function DiscardConfirmView({
  label,
  busy,
  onCancel,
  onConfirm,
}: {
  label: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <DialogFrame
      title={label}
      destructive
      onCancel={onCancel}
      actions={
        <Button
          variant="destructive"
          size="sm"
          onClick={onConfirm}
          disabled={busy}
        >
          Discard
        </Button>
      }
    >
      <p className="mt-2 text-sm text-muted-foreground">
        The contents are snapshotted first, and the notification that follows
        has Undo.
      </p>
    </DialogFrame>
  );
}

function IndexRow({
  entry,
  active,
  menuOpen,
  onSelect,
  onWarm,
  busy,
  ticked,
  onSetTicked,
  onDiscard,
  onOpen,
}: {
  entry: IndexEntry;
  active: boolean;
  menuOpen: boolean;
  onSelect: (key: string) => void;
  onWarm: ((file: ChangedFile) => void) | undefined;
  busy: boolean;
  ticked: Ticked | undefined;
  onSetTicked: DiffChangesControls["onSetTicked"] | undefined;
  onDiscard: ((key: string) => void) | undefined;
  onOpen: ((path: string) => void) | undefined;
}) {
  const name = getBrowseLeafSegment(entry.path);
  const folder = entry.path.slice(0, -name.length - 1);
  const { mark, className } = entry.mark;
  const { row } = entry;
  const select = () => onSelect(entry.key);

  return (
    // Outer div handles clicks and context-menu lookup so the checkbox isn't
    // nested inside a button.
    <div
      role="presentation"
      data-slot="diff-index-row"
      data-row-key={entry.key}
      onClick={select}
      {...warmOnRest(onWarm && row ? () => onWarm(row) : undefined)}
      className={cn(
        "flex w-full items-center gap-1.5 rounded-md px-2 transition-colors",
        active
          ? "bg-accent text-accent-foreground"
          : "hover:bg-accent/60 hover:text-foreground",
        menuOpen && !active && "bg-accent/50",
      )}
    >
      {row && ticked && onSetTicked && (
        <span
          role="presentation"
          onClick={(e) => e.stopPropagation()}
          className="flex shrink-0"
        >
          <SimpleTooltip
            tip={
              ticked === "partial"
                ? "Partly ticked: tick to include the whole file"
                : undefined
            }
          >
            {/* Native button avoids Base UI walking document labels on every render (~2s on 2k rows). */}
            <Checkbox
              nativeButton
              render={(props) => <button type="button" {...props} />}
              data-tick-drag
              checked={ticked === "all"}
              indeterminate={ticked === "partial"}
              disabled={busy}
              onCheckedChange={(next) => onSetTicked([row], next)}
              aria-label={
                ticked === "all"
                  ? `Leave ${row.path} out of the commit`
                  : `Include ${row.path} in the commit`
              }
            />
          </SimpleTooltip>
        </span>
      )}
      <button
        type="button"
        data-slot="diff-index-jump"
        aria-current={active || undefined}
        onClick={select}
        onDoubleClick={
          onOpen && !entry.deleted ? () => onOpen(entry.path) : undefined
        }
        className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
      >
        <span
          aria-hidden
          className={cn(
            "w-2.5 shrink-0 text-center font-mono text-2xs font-semibold",
            className,
          )}
        >
          {mark}
        </span>
        {/* 1lh + flex-wrap hides folders narrower than 3em on a clipped second line instead of a sliver. */}
        <span className="flex h-[1lh] min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 overflow-hidden text-xs">
          <span className="max-w-full shrink-0 truncate">{name}</span>
          {/* dir="rtl" truncates from the start so the nearest parent folder stays visible. <bdi> keeps LTR order. */}
          {folder && (
            <span
              dir="rtl"
              className="min-w-[3em] flex-1 basis-0 truncate text-left text-2xs text-muted-foreground"
            >
              <bdi>{folder}</bdi>
            </span>
          )}
        </span>
        {entry.stats && (
          <DiffStats
            additions={entry.stats.additions}
            deletions={entry.stats.deletions}
            compact
          />
        )}
      </button>
      {/* Touch devices have no discoverable context-menu gesture, so show an inline discard button. */}
      {row && onDiscard && (
        <Button
          variant="ghost-destructive"
          size="icon-xs"
          onClick={(e) => {
            e.stopPropagation();
            onDiscard(entry.key);
          }}
          disabled={busy}
          aria-label={`Discard changes to ${entry.path}`}
          className="hidden phone:inline-flex"
        >
          <Undo2 aria-hidden />
        </Button>
      )}
    </div>
  );
}

function FileMenu({
  entry,
  changes,
  onOpen,
  onDiscard,
}: {
  entry: IndexEntry;
  changes: DiffChangesControls | undefined;
  onOpen: ((path: string) => void) | undefined;
  onDiscard: () => void;
}) {
  const { row } = entry;
  const ticked = row && changes ? tickedOf(changes.picks, row) : undefined;
  return (
    <ContextMenuContent>
      {row?.conflicted && changes && (
        <>
          <DropdownMenuItem
            disabled={changes.busy}
            onClick={() => changes.onResolve(row.path, "mine")}
          >
            <ArrowLeftToLine />
            Keep mine
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={changes.busy}
            onClick={() => changes.onResolve(row.path, "theirs")}
          >
            <ArrowRightToLine />
            Take theirs
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={changes.busy}
            onClick={() => changes.onResolve(row.path, "as-is")}
          >
            <Check />
            Mark as resolved
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      {row && changes && !row.conflicted && (
        <DropdownMenuItem
          disabled={changes.busy}
          onClick={() => changes.onSetTicked([row], ticked !== "all")}
        >
          {ticked === "all" ? <Minus /> : <Check />}
          {ticked === "all"
            ? "Leave out of the commit"
            : ticked === "partial"
              ? "Include the whole file"
              : "Include in the commit"}
        </DropdownMenuItem>
      )}
      {onOpen && !entry.deleted && (
        <DropdownMenuItem onClick={() => onOpen(entry.path)}>
          <FilePen />
          Open in editor
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        onClick={() => void navigator.clipboard.writeText(entry.path)}
      >
        <Copy />
        Copy path
      </DropdownMenuItem>
      {row && changes && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={changes.busy}
            onClick={onDiscard}
          >
            <Undo2 />
            Discard changes…
          </DropdownMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
}
