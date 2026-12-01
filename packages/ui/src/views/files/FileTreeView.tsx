import { Fragment, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, FilePen, Loader2 } from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../primitives/context-menu.tsx";
import { DropdownMenuItem } from "../../primitives/dropdown-menu.tsx";
import { MaterialIcon } from "../../primitives/material-icon.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";
import { opensOnPress, warmOnRest } from "../../lib/pointerIntent.ts";
import { parentOf } from "./treePaths.ts";
import { SHOWS_LATE } from "../../primitives/skeleton.tsx";

export function FileTreeView({
  expanded,
  onToggleFolder,
  onOpenFile,
  className,
  children,
}: {
  expanded: ReadonlySet<string>;
  onToggleFolder: (path: string, open: boolean) => void;
  onOpenFile?: (path: string) => void;
  className?: string;
  children: (menuPath: string | null) => ReactNode;
}) {
  // Keep path while closing so the menu stays populated during its exit
  // transition.
  const [menu, setMenu] = useState<{ path: string; open: boolean } | null>(
    null,
  );
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const rows = [
      ...e.currentTarget.querySelectorAll<HTMLElement>("[data-tree-path]"),
    ];
    if (rows.length === 0) return;
    const active = e.currentTarget.ownerDocument.activeElement;
    const at = rows.findIndex((row) => row === active);
    if (at === -1 && e.key.startsWith("Arrow")) {
      e.preventDefault();
      return rows.find((row) => row.tabIndex === 0)?.focus();
    }
    const row = rows[at];
    const focus = (i: number) => {
      e.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, i))]?.focus();
    };
    switch (e.key) {
      case "ArrowDown":
        return focus(at + 1);
      case "ArrowUp":
        return focus(at - 1);
      case "Home":
        return focus(0);
      case "End":
        return focus(rows.length - 1);
      case "ArrowRight": {
        if (!row || row.dataset["treeFolder"] === undefined) return;
        const path = row.dataset["treePath"] ?? "";
        if (expanded.has(path)) return focus(at + 1);
        e.preventDefault();
        return onToggleFolder(path, true);
      }
      case "ArrowLeft": {
        if (!row) return;
        const path = row.dataset["treePath"] ?? "";
        if (row.dataset["treeFolder"] !== undefined && expanded.has(path)) {
          e.preventDefault();
          return onToggleFolder(path, false);
        }
        const parent = parentOf(path);
        if (parent === "") return;
        return focus(rows.findIndex((r) => r.dataset["treePath"] === parent));
      }
    }
  };

  return (
    <ContextMenu
      disabled={!onOpenFile}
      open={menu?.open ?? false}
      onOpenChange={(open, details) => {
        if (!open) {
          setMenu((current) => current && { ...current, open: false });
          return;
        }
        const target = details.event.target;
        const file =
          target instanceof Element
            ? target.closest("[data-tree-path]:not([data-tree-folder])")
            : null;
        const path = file?.getAttribute("data-tree-path");
        if (path) setMenu({ path, open: true });
      }}
    >
      <ContextMenuTrigger
        render={
          <div
            data-slot="file-tree"
            role="tree"
            aria-label="Files"
            tabIndex={-1}
            ref={takeFocus}
            onKeyDown={onKeyDown}
            className={cn(
              "flex flex-col overflow-y-auto p-1 outline-none",
              className,
            )}
          />
        }
      >
        {children(menu?.open ? menu.path : null)}
      </ContextMenuTrigger>
      {menu && onOpenFile && (
        <ContextMenuContent>
          <DropdownMenuItem onClick={() => onOpenFile(menu.path)}>
            <FilePen />
            Open in editor
          </DropdownMenuItem>
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}

export function FileTreeRowsView({
  parent,
  entries,
  depth,
  selectedPath,
  expanded,
  tabStop,
  menuPath,
  onToggleFolder,
  onSelectFile,
  onOpenFile,
  warm,
  renderFolder,
}: {
  parent: string;
  entries: readonly { name: string; isDirectory: boolean; ignored: boolean }[];
  depth: number;
  selectedPath: string | null;
  expanded: ReadonlySet<string>;
  tabStop: string | null;
  menuPath?: string | null;
  onToggleFolder: (path: string, open: boolean) => void;
  onSelectFile: (path: string) => void;
  onOpenFile?: (path: string) => void;
  warm?: { file: (path: string) => void; folder: (path: string) => void };
  renderFolder: (path: string) => ReactNode;
}) {
  return entries.map((entry, index) => {
    const path = parent ? `${parent}/${entry.name}` : entry.name;

    const open = entry.isDirectory && expanded.has(path);
    const selected = path === selectedPath;
    return (
      <Fragment key={path}>
        <button
          type="button"
          role="treeitem"
          data-slot="file-tree-row"
          data-tree-path={path}
          data-tree-folder={entry.isDirectory ? "" : undefined}
          aria-level={depth + 1}
          aria-expanded={entry.isDirectory ? open : undefined}
          aria-selected={entry.isDirectory ? undefined : selected}
          tabIndex={
            path === tabStop || (tabStop === null && depth === 0 && index === 0)
              ? 0
              : -1
          }
          ref={selected ? revealRow : undefined}
          {...opensOnPress(() =>
            entry.isDirectory
              ? onToggleFolder(path, !open)
              : onSelectFile(path),
          )}
          {...warmOnRest(
            warm && !open && !selected
              ? () => (entry.isDirectory ? warm.folder : warm.file)(path)
              : undefined,
          )}
          onDoubleClick={
            entry.isDirectory || !onOpenFile
              ? undefined
              : () => onOpenFile(path)
          }
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
          className={cn(
            "flex w-full shrink-0 items-center gap-1.5 rounded-md py-1 pr-2 text-left",
            selected
              ? "bg-accent text-accent-foreground"
              : "hover:bg-accent/60 hover:text-foreground",
            path === menuPath && !selected && "bg-accent/50",
            entry.ignored && !selected && "opacity-55",
          )}
        >
          <ChevronRight
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform",
              !entry.isDirectory && "invisible",
              open && "rotate-90",
            )}
          />
          <MaterialIcon
            kind={entry.isDirectory ? "folder" : "file"}
            name={entry.name}
            expanded={open}
            className="size-4"
          />
          <SimpleTooltip whenTruncated lazy tip={entry.name}>
            <span className="min-w-0 flex-1 truncate font-mono text-2xs">
              {entry.name}
            </span>
          </SimpleTooltip>
        </button>
        {open && renderFolder(path)}
      </Fragment>
    );
  });
}

// Module-level ref callback so unchanged selections don't re-scroll on every
// render.
const revealRow = (row: HTMLButtonElement | null) =>
  row?.scrollIntoView({ block: "nearest" });

function takeFocus(tree: HTMLDivElement | null) {
  if (tree && tree.ownerDocument.activeElement === tree.ownerDocument.body) {
    tree.focus({ preventScroll: true });
  }
}

export function FileTreeNoteView({
  depth,
  loading = false,
  children,
}: {
  depth: number;
  loading?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="none"
      style={{ paddingLeft: `${depth * 12 + 22}px` }}
      className={cn(
        "flex shrink-0 items-center gap-1.5 py-1 text-2xs text-muted-foreground",
        loading && SHOWS_LATE,
      )}
    >
      {loading && <Loader2 aria-hidden className="size-3 animate-spin" />}
      {children}
    </div>
  );
}
