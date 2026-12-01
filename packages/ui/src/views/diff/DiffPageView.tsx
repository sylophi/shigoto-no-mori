import type { ReactNode, Ref } from "react";
import {
  DEFAULT_VIRTUAL_FILE_METRICS,
  type FileDiffContentsLoader,
  type FileDiffMetadata,
  type VirtualFileMetrics,
  type Virtualizer,
} from "@pierre/diffs";
import { FileDiff, VirtualizerContext } from "@pierre/diffs/react";
import {
  FileDiff as FileDiffIcon,
  Files,
  Loader2,
  WrapText,
} from "lucide-react";
import { PAGE_HEADER_PADDING } from "../shared/PageHeaderView.tsx";
import { CenteredMessage } from "../../primitives/centered-message.tsx";
import { EmptyPanel } from "../../primitives/empty-panel.tsx";
import { ChipButton } from "../../primitives/chip-button.tsx";
import { CopyButton } from "../../primitives/copy-button.tsx";
import { IconButton } from "../../primitives/icon-button.tsx";
import { SegmentedControl } from "../../primitives/segmented-control.tsx";
import { BottomSheet } from "../../primitives/sheet.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { fileKey, filePatch, isBinaryChange } from "../../lib/patchFiles.ts";
import { cn } from "../../lib/utils.ts";
import {
  CODE_GAP_BLOCK,
  CODE_LINE_HEIGHT,
  CODE_STYLE,
  CODE_THEME,
} from "./codeTheme.ts";
import {
  type FindBar,
  FindBarView,
  FindButtonView,
  type FindToggle,
} from "../shared/FindBarView.tsx";
import {
  HunkBarView,
  hunkAnnotations,
  type HunkControls,
} from "./HunkBarView.tsx";
import { SHOWS_LATE } from "../../primitives/skeleton.tsx";

export type DiffStyle = "unified" | "split";

const DIFF_STYLE_OPTIONS = [
  { value: "unified", label: "Unified" },
  { value: "split", label: "Split" },
] as const;

const DIFF_THEME = {
  ...CODE_THEME,
  // The separator under the last hunk is hidden: until the sides load it
  // can't count what follows. It keeps its space, which pierre's layout counts.
  hunkSeparators: "line-info-basic" as const,
  expansionLineCount: 20,
  // Put additions before deletions to match DiffStats.
  unsafeCSS: `${CODE_THEME.unsafeCSS} [data-separator="line-info-basic"] { height: ${CODE_LINE_HEIGHT}px; } [data-separator-last] { visibility: hidden; } [data-separator-content] { font-family: var(--font-sans); font-size: var(--text-2xs); } [data-additions-count] { order: -1; }`,
};

const BINARY_THEME = {
  ...DIFF_THEME,
  unsafeCSS: `${DIFF_THEME.unsafeCSS} [data-deletions-count], [data-additions-count] { display: none; }`,
};

// Pierre's virtualizer uses these without measuring rows, so values must match
// CODE_STYLE in whole pixels.
const DIFF_METRICS: VirtualFileMetrics = {
  ...DEFAULT_VIRTUAL_FILE_METRICS,
  lineHeight: CODE_LINE_HEIGHT,
  hunkSeparatorHeight: CODE_LINE_HEIGHT,
  // Measured height of pierre's header at CODE_STYLE sizes.
  diffHeaderHeight: 30,
  spacing: CODE_GAP_BLOCK,
};

export function DiffPageView({
  takeover,
  header,
  findBar,
  pane,
  sheet,
}: {
  takeover: ReactNode;
  header: ReactNode;
  findBar: FindBar | null;
  pane: ReactNode;
  sheet: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col">
      {takeover}
      {header}
      {findBar && <FindBarView {...findBar} />}
      {pane}
      {sheet}
    </div>
  );
}

export function DiffHeaderView({
  title,
  subtitle,
  subtitleEnd,
  files,
  find,
  wrapLines,
  onToggleWrap,
  diffStyle,
  onDiffStyle,
  details,
}: {
  title: ReactNode;
  subtitle: ReactNode;
  subtitleEnd?: ReactNode;
  files: { label: string; count: number; onOpen: () => void } | null;
  find: FindToggle | null;
  wrapLines: boolean;
  onToggleWrap: () => void;
  diffStyle: DiffStyle;
  onDiffStyle: (style: DiffStyle) => void;
  details: ReactNode;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-3 border-b border-border",
        PAGE_HEADER_PADDING,
      )}
    >
      <div className="flex items-start justify-between gap-6 phone:flex-wrap phone:gap-3">
        <div className="min-w-0 flex-1 space-y-1 phone:basis-full">
          <SimpleTooltip whenTruncated tip={title}>
            <h1 className="truncate text-lg font-medium tracking-tight select-text phone:whitespace-normal">
              {title}
            </h1>
          </SimpleTooltip>
          <div className="flex items-center gap-1">
            <SimpleTooltip whenTruncated tip={subtitle}>
              <p className="min-w-0 truncate text-xs text-muted-foreground select-text">
                {subtitle}
              </p>
            </SimpleTooltip>
            {subtitleEnd}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 self-center">
          {files && (
            <ChipButton
              onClick={files.onOpen}
              aria-label={`${files.label} (${files.count})`}
              className="py-1.5"
            >
              <Files aria-hidden className="size-3.5" />
              <span className="tabular">{files.count}</span>
            </ChipButton>
          )}
          {find && <FindButtonView {...find} />}
          <SimpleTooltip tip="Wrap long lines">
            <IconButton
              onClick={onToggleWrap}
              aria-pressed={wrapLines}
              aria-label="Wrap long lines"
            >
              <WrapText aria-hidden className="size-4" />
            </IconButton>
          </SimpleTooltip>
          <SegmentedControl
            aria-label="Diff layout"
            className="self-center"
            optionClassName="px-2 py-1 text-xs"
            value={diffStyle}
            onChange={onDiffStyle}
            options={DIFF_STYLE_OPTIONS}
          />
        </div>
      </div>
      {details}
    </header>
  );
}

export function DiffPaneView({
  scrollRef,
  listRef,
  state,
  message,
  virtualizer,
  children,
}: {
  scrollRef?: Ref<HTMLDivElement>;
  listRef?: Ref<HTMLDivElement>;
  state: "loading" | "error" | "empty" | "files";
  message: ReactNode;
  virtualizer: Virtualizer | null;
  children: ReactNode;
}) {
  return (
    <div
      ref={scrollRef}
      className="min-h-0 min-w-0 flex-1 overflow-auto bg-background"
    >
      {state === "loading" ? (
        <CenteredMessage className={SHOWS_LATE}>
          <Loader2 aria-hidden className="mr-2 size-3.5 animate-spin" />
          Computing diff…
        </CenteredMessage>
      ) : state === "error" ? (
        <CenteredMessage className="px-6">
          Couldn't compute diff.
        </CenteredMessage>
      ) : state === "empty" ? (
        <CenteredMessage className="px-6 text-center">
          {message}
        </CenteredMessage>
      ) : (
        <div
          ref={listRef}
          data-slot="diff-view"
          className="p-2 select-text"
          style={CODE_STYLE}
        >
          {virtualizer ? (
            <VirtualizerContext value={virtualizer}>
              {children}
            </VirtualizerContext>
          ) : (
            children
          )}
        </div>
      )}
    </div>
  );
}

export function DiffFilesSheetView({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={title}>
      <div className="flex h-[70cqh] w-full flex-col">{children}</div>
    </BottomSheet>
  );
}

export function DiffFileRowView({
  fileDiff,
  diffStyle,
  wrapLines,
  themeType,
  hunks,
  busy,
  media,
  loadSides,
  patch,
}: {
  fileDiff: FileDiffMetadata;
  diffStyle: DiffStyle;
  wrapLines: boolean;
  themeType: "light" | "dark";
  hunks: HunkControls | undefined;
  busy: boolean;
  media?: ReactNode;
  loadSides?: FileDiffContentsLoader;
  patch?: string;
}) {
  const binary = isBinaryChange(fileDiff);
  return (
    // Pierre renders the header in shadow DOM, so trigger copy-button
    // visibility from the file wrapper.
    <div data-diff-file={fileKey(fileDiff)} className="group/copy">
      <FileDiff
        fileDiff={fileDiff}
        options={{
          ...(binary ? BINARY_THEME : DIFF_THEME),
          diffStyle,
          overflow: wrapLines ? "wrap" : "scroll",
          themeType,
          loadDiffFiles: loadSides,
        }}
        metrics={DIFF_METRICS}
        lineAnnotations={hunks && hunkAnnotations(fileDiff, hunks)}
        renderAnnotation={
          hunks
            ? (annotation) => (
                <HunkBarView
                  group={annotation.metadata}
                  controls={hunks}
                  busy={busy}
                />
              )
            : undefined
        }
        renderHeaderFilenameSuffix={() => (
          <>
            <CopyButton
              value={fileDiff.name}
              label={`Copy ${fileDiff.name}`}
              size="xs"
            />
            {patch !== undefined && (
              <CopyButton
                value={() => filePatch(patch, fileDiff)}
                label={`Copy the diff of ${fileDiff.name}`}
                size="xs"
                icon={FileDiffIcon}
                tip="Copy diff"
              />
            )}
          </>
        )}
      />
      {binary &&
        (media || (
          <div className="pt-2">
            <EmptyPanel>Binary file, not shown.</EmptyPanel>
          </div>
        ))}
    </div>
  );
}
