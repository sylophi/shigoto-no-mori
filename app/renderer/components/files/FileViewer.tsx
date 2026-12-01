import { getFiletypeFromFileName, preloadHighlighter } from "@pierre/diffs";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { CODE_THEME } from "@shigomori/ui/views/diff/codeTheme.ts";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useLook } from "@/hooks/ui/useLook";
import { rememberFile } from "@/store/lastFiles";
import {
  useWorktreeFile,
  useWorktreeImage,
} from "@/hooks/worktrees/useWorktreeFile";
import { formatBytes } from "@shigomori/ui/lib/formatBytes.ts";
import { queryKeys } from "@/lib/queryKeys";
import { revealInFolder } from "@/lib/openExternal";
import type { WorktreeFile } from "@shigomori/contracts/schemas";
import {
  CodeFileView,
  type FileShown,
  FileViewerView,
  MarkdownFileView,
  MediaFileView,
} from "@shigomori/ui/views/files/FileViewerView.tsx";
import { useRemoteImage } from "@/hooks/projects/useRemoteImage";
import { useApi } from "@/lib/runtime/pageApi";
import { useFileFind } from "./useFileFind";

export function FileViewer({
  projectId,
  worktreeId,
  path,
  revealRoot,
}: {
  projectId: string;
  worktreeId: string;
  path: string;
  // Null on a peer's page, where Finder would be the wrong machine's.
  revealRoot: string | null;
}) {
  const api = useApi();
  const { data, isPending, isError } = useWorktreeFile(
    projectId,
    worktreeId,
    path,
  );
  const { deviceId } = useHostScope();
  const read = data !== undefined;
  const missing = data?.kind === "missing";
  useEffect(() => {
    if (read) {
      rememberFile({ deviceId, projectId, worktreeId }, missing ? null : path);
    }
  }, [deviceId, projectId, worktreeId, path, read, missing]);
  const remoteImage = useRemoteImage(projectId);
  const localImage = useWorktreeImage(projectId, worktreeId, path);
  const name = path.slice(path.lastIndexOf("/") + 1);
  const [shown, setShown] = useState<FileShown>("preview");
  const text =
    data?.kind === "text" && data.contents.length > 0 ? data.contents : null;
  const preview = text === null ? null : previewOf(name);
  const bodyRef = useRef<HTMLDivElement>(null);
  const find = useFileFind(
    bodyRef,
    path,
    text !== null && !(preview === "svg" && shown === "preview"),
  );
  return (
    <FileViewerView
      path={path}
      size={data && data.kind !== "missing" ? data.size : null}
      shown={preview === null ? null : { value: shown, onChange: setShown }}
      onReveal={
        revealRoot === null
          ? null
          : () =>
              revealInFolder(
                api,
                `${revealRoot}/${path}`,
                "Couldn't reveal the file",
              )
      }
      reading={isPending}
      find={find.toggle}
      findBar={find.bar}
      bodyRef={bodyRef}
      message={
        isPending
          ? null
          : isError
            ? "Couldn't read the file."
            : text === null && data.kind !== "media"
              ? placeholderFor(data)
              : null
      }
    >
      {text !== null && preview !== null && shown === "preview" ? (
        preview === "markdown" ? (
          <MarkdownFileView
            source={text}
            remoteImage={remoteImage}
            localImage={localImage}
          />
        ) : (
          // As an image, which runs none of the scripts an SVG can hold.
          <MediaFileView
            mime="image/svg+xml"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`}
          />
        )
      ) : text !== null ? (
        <CodeFile name={name} contents={text} />
      ) : (
        data?.kind === "media" && (
          <MediaFileView
            mime={data.mime}
            src={`data:${data.mime};base64,${data.base64}`}
          />
        )
      )}
    </FileViewerView>
  );
}

function previewOf(name: string): "markdown" | "svg" | null {
  if (/\.(md|markdown)$/i.test(name)) return "markdown";
  if (/\.svg$/i.test(name)) return "svg";
  return null;
}

function placeholderFor(file: WorktreeFile): string {
  switch (file.kind) {
    case "missing":
      return "This file is no longer in the worktree.";
    case "binary":
      return "Binary file, not shown.";
    case "tooLarge":
      return `Too large to show here (${formatBytes(file.size)}).`;
    case "text":
    case "media":
      return "Empty file.";
  }
}

// Mounted only once the shared highlighter holds the language: pierre's File
// treats a <pre> in its shadow root as prerendered, so a remount before the
// first paint (StrictMode, a language loading) never paints.
function CodeFile({ name, contents }: { name: string; contents: string }) {
  // Pierre picks its theme off the shadow root's color-scheme, which follows
  // the OS unless told otherwise.
  const { resolved } = useLook();
  const lang = getFiletypeFromFileName(name);
  const { isPending } = useQuery({
    queryKey: queryKeys.codeHighlighter(lang),
    queryFn: async () => {
      await preloadHighlighter({
        themes: Object.values(CODE_THEME.theme),
        langs: [lang],
      });
      return true;
    },
    staleTime: Infinity,
    gcTime: Infinity,
    // A language that won't load leaves the file plain.
    retry: false,
    meta: { silentError: true },
  });
  if (isPending) return null;
  return <CodeFileView name={name} contents={contents} themeType={resolved} />;
}
