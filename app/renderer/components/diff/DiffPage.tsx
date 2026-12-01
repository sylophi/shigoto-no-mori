import { useEffect, useRef, useState, type ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import {
  parsePatchFiles,
  Virtualizer,
  type FileDiffMetadata,
} from "@pierre/diffs";
// oxlint-disable-next-line import/default -- vite's ?worker import is the worker's constructor
import PatchFilesWorker from "./patchFiles.worker.ts?worker";
import { useLook } from "@/hooks/ui/useLook";
import { useWorktreeName } from "@/hooks/worktrees/useWorktreeTitle";
import { useClaimPageBack } from "@/hooks/ui/usePageBack";
import { useOpenInEditor } from "@/hooks/launchers/useLaunchers";
import { useDiffSides } from "@/hooks/worktrees/useWorktreeFile";
import { usePhoneLayout } from "@/hooks/ui/useViewport";
import { SidebarTakeover } from "@/components/sidebar/SidebarTakeover";
import { GitPageActions } from "@/components/worktreeDetail/git/GitPageActions";
import { GitPageSidebar } from "@/components/worktreeDetail/git/GitPageSidebar";
import type { GitTab } from "@shigomori/ui/views/worktreeDetail/git/GitPageSidebarView.tsx";
import type { Worktree } from "@shigomori/contracts/schemas";
import type { DiffChangesControls } from "@shigomori/ui/views/diff/changesControls.ts";
import {
  DiffFileRowView,
  DiffFilesSheetView,
  DiffHeaderView,
  DiffPageView,
  DiffPaneView,
  type DiffStyle,
} from "@shigomori/ui/views/diff/DiffPageView.tsx";
import {
  changeEntries,
  fileKey,
  isMediaBinary,
  namesBlobsInFull,
  patchEntries,
} from "@shigomori/ui/lib/patchFiles.ts";
import { DiffFileIndex } from "./DiffFileIndex";
import { HighlightWorkers } from "./HighlightWorkers";
import { MediaDiff } from "./MediaDiff";
import { useDiffFind } from "./useDiffFind";
import { readStored, writeStored } from "@/lib/localStorage";

const WRAP_STORAGE_KEY = "diff.wrapLines";

// Below 1 MB, parsing inline (~10 ms) is faster than spawning a worker.
const PARSE_IN_WORKER_FROM = 1_000_000;

const NO_FILES: FileDiffMetadata[] = [];

type Parse = { patch: string; files: FileDiffMetadata[] };

const byName = (files: FileDiffMetadata[]) =>
  files.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

function usePatchFiles(
  patch: string | undefined,
  page: string,
): Parse | undefined {
  const big =
    patch !== undefined && patch.length >= PARSE_IN_WORKER_FROM
      ? patch
      : undefined;
  const [parsed, setParsed] = useState<Parse & { page: string }>();
  useEffect(() => {
    if (big === undefined) return;
    const worker = new PatchFilesWorker();
    worker.addEventListener(
      "message",
      (event: MessageEvent<FileDiffMetadata[]>) => {
        setParsed({ page, patch: big, files: byName(event.data) });
        worker.terminate();
      },
    );
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker's postMessage takes no origin
    worker.postMessage(big);
    return () => worker.terminate();
  }, [big, page]);
  if (patch === undefined) return { patch: "", files: NO_FILES };
  if (big === undefined)
    return {
      patch,
      files: byName(parsePatchFiles(patch).flatMap((p) => p.files)),
    };
  return parsed?.page === page ? parsed : undefined;
}

export function DiffPage({
  diff,
  onBack,
  worktree,
  title,
  subtitle,
  subtitleEnd,
  emptyMessage,
  changes,
  footer,
  details,
  git,
  retryMedia,
}: {
  diff: Pick<UseQueryResult<string>, "data" | "isLoading" | "error">;
  retryMedia?: { readonly retry: () => void; readonly retrying: boolean };
  onBack: () => void;
  worktree: Worktree;
  title: ReactNode;
  subtitle: ReactNode;
  subtitleEnd?: ReactNode;
  emptyMessage: ReactNode;
  changes?: DiffChangesControls;
  footer?: ReactNode;
  details?: ReactNode;
  // The Git page's sidebar, around the file index.
  git?: { tab: GitTab; selected?: string };
}) {
  const { data: patch, isLoading, error } = diff;
  const backLabel = useWorktreeName(worktree);
  useClaimPageBack(backLabel, onBack);
  const openInEditor = useOpenInEditor(worktree);
  const [diffStyle, setDiffStyle] = useState<DiffStyle>("unified");
  const [wrapLines, setWrapLines] = useState(
    () => readStored(WRAP_STORAGE_KEY) === "true",
  );
  const toggleWrap = () => {
    const next = !wrapLines;
    setWrapLines(next);
    writeStored(WRAP_STORAGE_KEY, String(next));
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  // Read scroller via parentElement because this ref runs before scrollRef on
  // mount. Keep listRef stable in state so rerenders do not trigger cleanUp and
  // disconnect rows.
  const [{ virtualizer, listRef }] = useState(() => {
    const made = new Virtualizer();
    return {
      virtualizer: made,
      listRef: (list: HTMLDivElement | null) => {
        const scroller = list?.parentElement;
        if (list && scroller) made.setup(scroller, list);
        else made.cleanUp();
      },
    };
  });
  const phone = usePhoneLayout();
  const [fileSheetOpen, setFileSheetOpen] = useState(false);
  // Override Pierre's shadow-root color-scheme (which defaults to OS
  // preference).
  const { resolved } = useLook();
  const loadSides = useDiffSides(worktree.projectId, worktree.id);

  const filesLabel = changes ? "Changed files" : "Files in this patch";

  // Exclude search.list since it only controls the sidebar view.
  const { pathname, search } = useLocation();
  const page = `${pathname}${JSON.stringify({ ...search, list: undefined })}\n${changes?.selectedKey ?? ""}`;
  const parse = usePatchFiles(patch, page);
  const allFiles = parse?.files ?? NO_FILES;

  const [picked, setPicked] = useState<string | null>(null);
  const shown =
    allFiles.find((file) => fileKey(file) === picked) ?? allFiles[0];
  const shownKey = shown && fileKey(shown);

  const showIndex = changes !== undefined || allFiles.length > 0;

  const indexEntries = changes
    ? changeEntries(changes.files)
    : patchEntries(allFiles);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [page, shownKey]);

  const selectFile = changes?.onSelect ?? setPicked;
  const indexProps = {
    entries: indexEntries,
    activeKey: changes ? changes.selectedKey : (shownKey ?? null),
    changes,
    footer,
    onOpen: openInEditor,
    className: "min-h-0 flex-1",
  };
  const sidebarWith = (index: ReactNode) =>
    git ? <GitPageSidebar worktree={worktree} {...git} files={index} /> : index;

  const selectFromSheet = (key: string) => {
    setFileSheetOpen(false);
    selectFile(key);
  };

  const find = useDiffFind({
    scrollRef,
    files: allFiles,
    diffStyle,
    toFile: setPicked,
  });

  const row = shown && (
    <DiffFileRowView
      // Remount per file so Pierre does not leave the previous file's rows in
      // the DOM for find.
      key={shownKey}
      fileDiff={shown}
      diffStyle={diffStyle}
      wrapLines={wrapLines}
      themeType={resolved}
      hunks={changes?.readOnly ? undefined : changes?.hunks}
      busy={changes?.busy ?? false}
      loadSides={namesBlobsInFull(shown) ? loadSides : undefined}
      patch={parse?.patch}
      media={
        isMediaBinary(shown) && (
          <MediaDiff
            projectId={worktree.projectId}
            worktreeId={worktree.id}
            fileDiff={shown}
            retry={retryMedia}
          />
        )
      }
    />
  );

  return (
    <HighlightWorkers>
      <DiffPageView
        takeover={
          <SidebarTakeover
            back={{ label: backLabel, onClick: onBack }}
            actions={git && <GitPageActions worktree={worktree} />}
          >
            {sidebarWith(
              showIndex && (
                <DiffFileIndex {...indexProps} onSelect={selectFile} />
              ),
            )}
          </SidebarTakeover>
        }
        header={
          <DiffHeaderView
            title={title}
            subtitle={subtitle}
            subtitleEnd={subtitleEnd}
            files={
              phone
                ? {
                    label: filesLabel,
                    count: indexEntries.length,
                    onOpen: () => setFileSheetOpen(true),
                  }
                : null
            }
            find={find.toggle}
            wrapLines={wrapLines}
            onToggleWrap={toggleWrap}
            diffStyle={diffStyle}
            onDiffStyle={setDiffStyle}
            details={details}
          />
        }
        findBar={find.bar}
        pane={
          <DiffPaneView
            scrollRef={scrollRef}
            listRef={listRef}
            state={
              isLoading || changes?.loading || parse === undefined
                ? "loading"
                : // Keep showing a cached PR patch if retrying media fails.
                  error && (patch === undefined || retryMedia === undefined)
                  ? "error"
                  : allFiles.length === 0
                    ? "empty"
                    : "files"
            }
            message={
              changes && changes.files.length > 0
                ? "No text changes to show for this file."
                : emptyMessage
            }
            virtualizer={virtualizer}
          >
            {row}
          </DiffPaneView>
        }
        sheet={
          phone && (
            <DiffFilesSheetView
              open={fileSheetOpen}
              onOpenChange={setFileSheetOpen}
              title={filesLabel}
            >
              {sidebarWith(
                showIndex && (
                  <DiffFileIndex {...indexProps} onSelect={selectFromSheet} />
                ),
              )}
            </DiffFilesSheetView>
          )
        }
      />
    </HighlightWorkers>
  );
}
