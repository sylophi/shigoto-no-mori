import { GitCommitHorizontal, PencilLine, Undo2 } from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { RelativeDate } from "../../primitives/relative-date.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import type { CommitSummary } from "@shigomori/contracts/schemas";

// Shown only while HEAD's commit is still local (canRewriteCommits): once a
// remote has it, rewriting it is a force-push conversation, not a button.
export function LastCommitStripView({
  commit,
  amending,
  canUndo,
  busy,
  onAmend,
  onUndo,
}: {
  commit: CommitSummary;
  amending: boolean;
  // False for a root commit: there is nothing before it to reset to.
  canUndo: boolean;
  busy: boolean;
  onAmend: () => void;
  onUndo: () => void;
}) {
  return (
    <div
      data-slot="last-commit-strip"
      className="flex h-7 items-center gap-2 px-3"
    >
      <GitCommitHorizontal
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <SimpleTooltip whenTruncated tip={commit.subject}>
        <p className="min-w-0 flex-1 truncate text-xs select-text">
          {commit.subject}
        </p>
      </SimpleTooltip>
      <span className="shrink-0 text-2xs text-muted-foreground">
        <RelativeDate date={commit.date} />
      </span>
      {!amending && (
        <span className="flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onAmend}
            disabled={busy}
            aria-label="Amend the last commit"
          >
            <PencilLine />
          </Button>
          {canUndo && (
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={onUndo}
              disabled={busy}
              aria-label="Undo the last commit"
            >
              <Undo2 />
            </Button>
          )}
        </span>
      )}
    </div>
  );
}
