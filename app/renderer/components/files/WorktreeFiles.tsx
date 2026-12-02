import { useState } from "react";
import { useScopedDeviceLabel } from "@/hooks/remote/useHostScope";
import { useQueryClient } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { SidebarTakeover } from "@/components/sidebar/SidebarTakeover";
import { WorktreeMissingView } from "@shigomori/ui/views/shared/WorktreeMissingView.tsx";
import { useOpenInEditor } from "@/hooks/launchers/useLaunchers";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostKey } from "@/lib/queryKeys";
import { usePhoneLayout } from "@/hooks/ui/useViewport";
import { useRouteWorktree } from "@/hooks/worktrees/useRouteWorktree";
import { useWarmFilesPage } from "@/hooks/worktrees/useWarmFilesPage";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { useWorktreeName } from "@/hooks/worktrees/useWorktreeTitle";
import { useClaimPageBack } from "@/hooks/ui/usePageBack";
import { peerFilesHiddenNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { readStored, writeStored } from "@/lib/localStorage";
import { withMember } from "@shigomori/ui/lib/toggleSet.ts";
import type { Worktree } from "@shigomori/contracts/schemas";
import { FileTree } from "./FileTree";
import { ancestorsOf } from "@shigomori/ui/views/files/treePaths.ts";
import { FileViewer } from "./FileViewer";
import {
  FilesHeaderView,
  FilesNoteView,
  FilesPageView,
  FilesTreeSheetView,
  HideIgnoredToggleView,
} from "@shigomori/ui/views/files/WorktreeFilesView.tsx";

const HIDE_IGNORED_STORAGE_KEY = "files.hideIgnored";

export function WorktreeFiles() {
  const { worktree, goBack, missing } = useRouteWorktree();
  if (!worktree) {
    return <WorktreeMissingView {...missing} />;
  }
  return <WorktreeFilesPage worktree={worktree} onBack={goBack} />;
}

// The pick lives in the route's search (`path`), so a link can open the page on
// a file.
function WorktreeFilesPage({
  worktree,
  onBack,
}: {
  worktree: Worktree;
  onBack: () => void;
}) {
  const nav = useWorktreeNav();
  const { remote, deviceId } = useHostScope();
  const queryClient = useQueryClient();
  // A verdict in flight counts as granted, so only a peer that said no gets
  // the note instead of the tree.
  const { canCommand } = useCommandAccess();
  const deviceLabel = useScopedDeviceLabel();
  const { projectId, id: worktreeId } = worktree;
  const { path } = useSearch({ strict: false }) as { path?: string };
  const selected = path ?? null;
  // The folders down to a linked file start open, so its row is there to see.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(selected === null ? [] : ancestorsOf(selected)),
  );
  const [hideIgnored, setHideIgnored] = useState(
    () => readStored(HIDE_IGNORED_STORAGE_KEY) !== "false",
  );
  const toggleHideIgnored = () => {
    const next = !hideIgnored;
    setHideIgnored(next);
    writeStored(HIDE_IGNORED_STORAGE_KEY, String(next));
  };
  const openInEditor = useOpenInEditor(worktree);
  const warm = useWarmFilesPage(worktree);
  const phone = usePhoneLayout();
  const backLabel = useWorktreeName(worktree);
  useClaimPageBack(backLabel, onBack);
  const [treeSheetOpen, setTreeSheetOpen] = useState(false);

  const toggleFolder = (folder: string, open: boolean) =>
    setExpanded((prev) => withMember(prev, folder, open));
  const selectFile = (file: string) => {
    setTreeSheetOpen(false);
    nav.toFiles(projectId, worktreeId, { path: file, replace: true });
  };
  // Nothing watches plain files (focus refetches the rest).
  const refresh = () => {
    const here = { projectId, worktreeId };
    void queryClient.invalidateQueries({
      queryKey: hostKey(deviceId, "sync", "worktreeFolder", here),
    });
    void queryClient.invalidateQueries({
      queryKey: hostKey(deviceId, "worktrees", "readFile", here),
    });
  };

  const treeProps = {
    projectId,
    worktreeId,
    selectedPath: selected,
    expanded,
    hideIgnored,
    onToggleFolder: toggleFolder,
    onSelectFile: selectFile,
    onOpenFile: openInEditor,
    warm,
  };
  const hideIgnoredToggle = (
    <HideIgnoredToggleView hidden={hideIgnored} onToggle={toggleHideIgnored} />
  );
  const viewer = selected !== null && (
    <FileViewer
      projectId={projectId}
      worktreeId={worktreeId}
      path={selected}
      revealRoot={remote ? null : worktree.path}
    />
  );

  return (
    <FilesPageView
      takeover={
        <SidebarTakeover
          back={{ label: backLabel, onClick: onBack }}
          actions={canCommand && hideIgnoredToggle}
        >
          {canCommand && <FileTree {...treeProps} className="min-h-0 flex-1" />}
        </SidebarTakeover>
      }
      header={
        <FilesHeaderView
          worktreeName={worktree.name}
          controls={
            canCommand
              ? {
                  onBrowse:
                    phone && selected !== null
                      ? () => setTreeSheetOpen(true)
                      : null,
                  hideIgnored: phone && hideIgnoredToggle,
                  onRefresh: refresh,
                }
              : null
          }
        />
      }
      body={
        !canCommand ? (
          <FilesNoteView peerNote={peerFilesHiddenNote(deviceLabel)} />
        ) : phone ? (
          // On a phone the tree is the page until a file is picked.
          viewer || (
            <FileTree {...treeProps} className="min-h-0 w-full flex-1" />
          )
        ) : (
          viewer || <FilesNoteView peerNote={null} />
        )
      }
      sheet={
        phone && (
          <FilesTreeSheetView
            open={treeSheetOpen}
            onOpenChange={setTreeSheetOpen}
          >
            <FileTree {...treeProps} className="h-[70cqh] w-full" />
          </FilesTreeSheetView>
        )
      }
    />
  );
}
