import { useWorktreeFolder } from "@/hooks/remote/useWorktreeFolder";
import {
  FileTreeNoteView,
  FileTreeRowsView,
  FileTreeView,
} from "@shigomori/ui/views/files/FileTreeView.tsx";
import { ancestorsOf } from "@shigomori/ui/views/files/treePaths.ts";

interface TreeCtx {
  projectId: string;
  worktreeId: string;
  selectedPath: string | null;
  expanded: ReadonlySet<string>;
  hideIgnored: boolean;
  onToggleFolder: (path: string, open: boolean) => void;
  onSelectFile: (path: string) => void;
  // Absent where the files aren't this machine's.
  onOpenFile: ((path: string) => void) | undefined;
  warm: { file: (path: string) => void; folder: (path: string) => void };
}

// Read one folder at a time as folders open, so a node_modules costs nothing
// until opened. Rows are one flat run of buttons in document order, whatever
// their depth, which keeps the arrow keys a sibling query away.
export function FileTree({
  className,
  ...ctx
}: TreeCtx & {
  className?: string;
}) {
  const { expanded, onToggleFolder, selectedPath, onOpenFile } = ctx;
  // With the open file's folder shut, the first row takes the tab stop, so
  // Tab always has a way in.
  const tabStop =
    selectedPath !== null &&
    ancestorsOf(selectedPath).every((folder) => expanded.has(folder))
      ? selectedPath
      : null;
  return (
    <FileTreeView
      expanded={expanded}
      onToggleFolder={onToggleFolder}
      onOpenFile={onOpenFile}
      className={className}
    >
      {(menuPath) => (
        <FolderRows ctx={{ ...ctx, tabStop, menuPath }} relative="" depth={0} />
      )}
    </FileTreeView>
  );
}

function FolderRows({
  ctx,
  relative,
  depth,
}: {
  // menuPath's row stays lit while its menu is up.
  ctx: TreeCtx & { tabStop: string | null; menuPath: string | null };
  relative: string;
  depth: number;
}) {
  const {
    selectedPath,
    expanded,
    hideIgnored,
    onToggleFolder,
    onSelectFile,
    onOpenFile,
    tabStop,
    menuPath,
  } = ctx;
  const { data, isPending, isError } = useWorktreeFolder(
    ctx.projectId,
    ctx.worktreeId,
    relative,
    false,
  );
  if (isPending) {
    return (
      <FileTreeNoteView depth={depth} loading>
        Loading…
      </FileTreeNoteView>
    );
  }
  if (isError) {
    return (
      <FileTreeNoteView depth={depth}>Couldn't read folder</FileTreeNoteView>
    );
  }
  const pathOf = (name: string) => (relative ? `${relative}/${name}` : name);
  // The folders down to the open file stay, so a linked ignored file still
  // has its row.
  const leadsToSelected = (path: string) =>
    selectedPath === path || !!selectedPath?.startsWith(`${path}/`);
  const entries = hideIgnored
    ? data.filter((e) => !e.ignored || leadsToSelected(pathOf(e.name)))
    : data;
  if (entries.length === 0) {
    return (
      <FileTreeNoteView depth={depth}>
        {data.length === 0 ? "Empty" : "Only ignored files"}
      </FileTreeNoteView>
    );
  }
  return (
    <FileTreeRowsView
      parent={relative}
      entries={entries}
      depth={depth}
      selectedPath={selectedPath}
      expanded={expanded}
      tabStop={tabStop}
      menuPath={menuPath}
      onToggleFolder={onToggleFolder}
      onSelectFile={onSelectFile}
      onOpenFile={onOpenFile}
      warm={ctx.warm}
      renderFolder={(path) => (
        <FolderRows ctx={ctx} relative={path} depth={depth + 1} />
      )}
    />
  );
}
