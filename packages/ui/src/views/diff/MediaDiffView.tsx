import type { ReactNode, Ref } from "react";
import { Loader2 } from "lucide-react";
import type { WorktreeFile } from "@shigomori/contracts/schemas";
import { Button } from "../../primitives/button.tsx";
import { CenteredMessage } from "../../primitives/centered-message.tsx";
import { EmptyPanel } from "../../primitives/empty-panel.tsx";
import { SHOWS_LATE } from "../../primitives/skeleton.tsx";
import { formatBytes } from "../../lib/formatBytes.ts";
import { cn } from "../../lib/utils.ts";
import { MediaFileView } from "../files/FileViewerView.tsx";

// With `unnamed` the patch names a side's blob only in short (a pull
// request's diff from GitHub), so neither side is read.
export function MediaDiffView({
  unnamed,
  children,
}: {
  unnamed?: {
    readonly onRetry: (() => void) | undefined;
    readonly retrying: boolean;
  };
  children?: ReactNode;
}) {
  if (unnamed) {
    return (
      <div className="pt-2">
        <EmptyPanel>
          <div className="flex flex-col items-center gap-2">
            <span>
              Not shown: this needs the pull request&apos;s commits, which
              couldn&apos;t be read here.
            </span>
            {unnamed.onRetry && (
              <Button
                size="sm"
                variant="secondary"
                disabled={unnamed.retrying}
                onClick={unnamed.onRetry}
              >
                {unnamed.retrying && (
                  <Loader2 aria-hidden className="size-3.5 animate-spin" />
                )}
                Try again
              </Button>
            )}
          </div>
        </EmptyPanel>
      </div>
    );
  }
  return <div className="flex gap-2 pt-2 phone:flex-col">{children}</div>;
}

export function MediaDiffSideView({
  side,
  file,
  reading,
  sideRef,
}: {
  side: "old" | "new";
  file: WorktreeFile | undefined;
  reading: boolean;
  // Read once scrolled near: a patch that regenerates a hundred
  // screenshots would otherwise ship every one of them up front.
  sideRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={sideRef}
      className={cn(
        "h-72 min-w-0 flex-1 rounded-md",
        side === "old" ? "bg-rose-500/10" : "bg-green-500/10",
      )}
    >
      {reading ? (
        <CenteredMessage className={SHOWS_LATE}>
          <Loader2 aria-hidden className="size-3.5 animate-spin" />
        </CenteredMessage>
      ) : file?.kind === "media" ? (
        <MediaFileView
          mime={file.mime}
          src={`data:${file.mime};base64,${file.base64}`}
        />
      ) : (
        <CenteredMessage className="px-6 text-center">
          {file?.kind === "tooLarge"
            ? `Too large to show here (${formatBytes(file.size)}).`
            : "Can't show this file here."}
        </CenteredMessage>
      )}
    </div>
  );
}
