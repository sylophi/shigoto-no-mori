import { type ReactNode, useState } from "react";
import {
  Check,
  Combine,
  Copy,
  Ellipsis,
  FolderGit2,
  GitBranchPlus,
  ListRestart,
  PencilLine,
  RotateCcw,
  TextCursorInput,
  Undo2,
} from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { useCopied } from "../../primitives/copy-button.tsx";
import { FOLD_FADE, ShowMoreButton } from "../../primitives/show-more.tsx";
import { useIsTruncated } from "../../hooks/useIsTruncated.ts";
import { cn } from "../../lib/utils.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../primitives/dropdown-menu.tsx";
import { pluralize } from "@shigomori/contracts/words";

export function CommitDetailsView({
  hash,
  description,
  onlyOn,
  busy,
  canAmend,
  onAmend,
  canReword,
  onReword,
  canSquash,
  onSquash,
  undoCount,
  onUndo,
  canRevert,
  onRevert,
  pickTargets,
  onPick,
  canCommand,
  onNewWorktree,
  onHardReset,
  dialog,
}: {
  hash: string;
  description: ReactNode;
  onlyOn: string | undefined;
  busy: boolean;
  canAmend: boolean;
  onAmend: () => void;
  canReword: boolean;
  onReword: () => void;
  canSquash: boolean;
  onSquash: () => void;
  undoCount: number | null;
  onUndo: () => void;
  canRevert: boolean;
  onRevert: () => void;
  pickTargets: readonly { id: string; branch: string; name: string }[];
  onPick: (worktreeId: string) => void;
  canCommand: boolean;
  onNewWorktree: () => void;
  onHardReset: () => void;
  dialog: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2.5 pt-1">
      {description}
      {onlyOn && (
        <p className="text-xs text-muted-foreground">
          Only on <span className="font-mono">{onlyOn}</span>, not on this
          branch yet.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {canAmend && (
          <Button variant="outline" size="xs" onClick={onAmend}>
            <PencilLine />
            Amend…
          </Button>
        )}
        {/* HEAD's message is amended with the rest of it. */}
        {canReword && !canAmend && (
          <Button
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={onReword}
          >
            <TextCursorInput />
            Reword…
          </Button>
        )}
        {canSquash && (
          <Button
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={onSquash}
          >
            <Combine />
            Squash
          </Button>
        )}
        {undoCount !== null && (
          <Button variant="outline" size="xs" disabled={busy} onClick={onUndo}>
            <Undo2 />
            {canAmend
              ? "Undo"
              : `Undo the ${pluralize(undoCount, "commit")} after it`}
          </Button>
        )}
        {!onlyOn && canRevert && (
          <Button
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={onRevert}
          >
            <RotateCcw />
            Revert
          </Button>
        )}
        {pickTargets.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="outline" size="xs" disabled={busy}>
                  <GitBranchPlus />
                  Copy to another worktree
                </Button>
              }
            />
            <DropdownMenuContent align="start" sideOffset={4}>
              {pickTargets.map((target) => (
                <DropdownMenuItem
                  key={target.id}
                  onClick={() => onPick(target.id)}
                >
                  <span className="font-mono">{target.branch}</span>
                  <span className="text-muted-foreground">{target.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {canCommand && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon-xs" aria-label="More">
                  <Ellipsis />
                </Button>
              }
            />
            <DropdownMenuContent align="start" sideOffset={4}>
              <DropdownMenuItem disabled={busy} onClick={onNewWorktree}>
                <FolderGit2 />
                New worktree from here
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                disabled={busy}
                onClick={onHardReset}
              >
                <ListRestart />
                Hard reset to here…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <CopyHashButton hash={hash} />
      </div>
      {dialog}
    </div>
  );
}

// Open, it scrolls past a share of the window, since the header it sits
// in stays put over the diff.
export function CommitDescriptionView({
  description,
}: {
  description: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [bodyRef, truncated] =
    useIsTruncated<HTMLParagraphElement>(description);
  return (
    <div className="flex flex-col items-start gap-1">
      <p
        ref={bodyRef}
        className={cn(
          "max-w-prose text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground select-text",
          expanded
            ? "max-h-[40vh] overflow-y-auto"
            : "max-h-[3lh] overflow-hidden",
          !expanded && truncated && FOLD_FADE,
        )}
      >
        {description}
      </p>
      {(expanded || truncated) && (
        <ShowMoreButton
          expanded={expanded}
          onToggle={() => {
            if (expanded && bodyRef.current) bodyRef.current.scrollTop = 0;
            setExpanded(!expanded);
          }}
          className="-mx-2"
        />
      )}
    </div>
  );
}

function CopyHashButton({ hash }: { hash: string }) {
  const [copied, copy] = useCopied(hash);
  return (
    <Button
      variant="ghost"
      size="xs"
      onClick={copy}
      aria-label={`Copy hash ${hash}`}
      className="ml-auto text-muted-foreground"
    >
      <span className="font-mono">{hash}</span>
      {copied ? <Check /> : <Copy />}
    </Button>
  );
}
