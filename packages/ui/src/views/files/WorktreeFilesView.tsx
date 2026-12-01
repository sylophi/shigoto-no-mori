import type { ReactNode } from "react";
import { EyeOff, Files, RefreshCw } from "lucide-react";
import { PAGE_HEADER_PADDING } from "../shared/PageHeaderView.tsx";
import { CenteredMessage } from "../../primitives/centered-message.tsx";
import { ChipButton } from "../../primitives/chip-button.tsx";
import { IconButton } from "../../primitives/icon-button.tsx";
import { BottomSheet } from "../../primitives/sheet.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";

export function FilesPageView({
  takeover,
  header,
  body,
  sheet,
}: {
  takeover: ReactNode;
  header: ReactNode;
  body: ReactNode;
  sheet: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col">
      {takeover}
      {header}
      {body}
      {sheet}
    </div>
  );
}

export function FilesHeaderView({
  worktreeName,
  controls,
}: {
  worktreeName: string;
  controls: {
    onBrowse: (() => void) | null;
    hideIgnored: ReactNode;
    onRefresh: () => void;
  } | null;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-3 border-b border-border",
        PAGE_HEADER_PADDING,
      )}
    >
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="truncate text-lg font-medium tracking-tight">Files</h1>
          <SimpleTooltip whenTruncated tip={worktreeName}>
            <p className="truncate font-mono text-xs text-muted-foreground select-text">
              {worktreeName}
            </p>
          </SimpleTooltip>
        </div>
        {controls && (
          <div className="flex shrink-0 items-center gap-2 self-center">
            {controls.onBrowse && (
              <ChipButton
                onClick={controls.onBrowse}
                aria-label="Browse files"
                className="py-1.5"
              >
                <Files aria-hidden className="size-3.5" />
              </ChipButton>
            )}
            {controls.hideIgnored}
            <IconButton onClick={controls.onRefresh} aria-label="Refresh files">
              <RefreshCw aria-hidden className="size-3.5" />
            </IconButton>
          </div>
        )}
      </div>
    </header>
  );
}

export function HideIgnoredToggleView({
  hidden,
  onToggle,
}: {
  hidden: boolean;
  onToggle: () => void;
}) {
  return (
    <SimpleTooltip tip="Hide ignored files">
      <IconButton
        onClick={onToggle}
        aria-pressed={hidden}
        aria-label="Hide ignored files"
      >
        <EyeOff aria-hidden className="size-4" />
      </IconButton>
    </SimpleTooltip>
  );
}

export function FilesNoteView({ peerNote }: { peerNote: string | null }) {
  return peerNote !== null ? (
    <CenteredMessage className="px-6 text-center">{peerNote}</CenteredMessage>
  ) : (
    <CenteredMessage className="min-h-0 flex-1 bg-background px-6">
      Pick a file to view it.
    </CenteredMessage>
  );
}

export function FilesTreeSheetView({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="Files">
      {children}
    </BottomSheet>
  );
}
