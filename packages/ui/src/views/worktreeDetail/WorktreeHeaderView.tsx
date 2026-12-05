import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Layers2 } from "lucide-react";
import { IconButton } from "../../primitives/icon-button.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../primitives/popover.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";
import { DiffButtonView } from "./DiffButtonView.tsx";
import { EditableTitleView, type TitleEdit } from "./EditableTitleView.tsx";

export function WorktreeHeaderView({
  title,
  titleEdit,
  pr,
  branchTitle,
  github,
  stack,
  diff,
  branchKey,
}: {
  title: string;
  titleEdit?: TitleEdit;
  pr?: {
    titleLink: ReactNode;
    stateLabel: ReactNode;
    base: string;
    mergeVerb: string;
    author?: string;
  };
  branchTitle: ReactNode;
  github?: ReactNode;
  stack?: { name: string; list: ReactNode };
  diff?: {
    changedFiles: number;
    additions: number;
    deletions: number;
    onClick: () => void;
  };
  // Changes when the branch title's own width does.
  branchKey?: string;
}) {
  const lineRef = useRef<HTMLDivElement>(null);
  const branchRef = useRef<HTMLDivElement>(null);
  const showBase = useBaseFits(lineRef, branchRef, branchKey);
  return (
    <>
      <div className="mb-1 flex min-w-0 items-center gap-3">
        <EditableTitleView title={title} edit={titleEdit}>
          {pr?.titleLink}
        </EditableTitleView>
        {pr && (
          <span className="ml-auto inline-flex shrink-0">{pr.stateLabel}</span>
        )}
      </div>
      {/* Never wraps: the author gives way first, then the base, then the branch. */}
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div
          ref={lineRef}
          className="flex min-w-0 grow items-center gap-1.5 text-sm text-muted-foreground"
        >
          {pr && showBase && (
            <>
              <SimpleTooltip whenTruncated tip={pr.base}>
                <span
                  data-pr-base
                  className="min-w-6 shrink-[1000] truncate font-mono text-foreground/80"
                >
                  {pr.base}
                </span>
              </SimpleTooltip>
              <ArrowLeft
                aria-label={pr.mergeVerb}
                className="size-3.5 shrink-0 opacity-60"
              />
            </>
          )}
          {/* Whole while the base shows: a fraction of a pixel shared would
              cut the branch. */}
          <div
            ref={branchRef}
            className={cn("flex min-w-0 grow", pr && showBase && "shrink-0")}
          >
            {branchTitle}
          </div>
        </div>
        {pr?.author && (
          <span className="min-w-0 shrink-[2000] truncate text-sm text-muted-foreground select-text">
            by <span className="text-foreground/80">@{pr.author}</span>
          </span>
        )}
        <div className="flex shrink-0 items-center gap-1">
          {stack && (
            <Popover>
              <SimpleTooltip tip={stack.name}>
                <PopoverTrigger
                  render={
                    <IconButton
                      aria-label={stack.name}
                      className="data-[popup-open]:bg-accent data-[popup-open]:text-foreground"
                    >
                      <Layers2 aria-hidden className="size-3.5" />
                    </IconButton>
                  }
                />
              </SimpleTooltip>
              <PopoverContent align="end" className="w-96 space-y-1.5">
                <p className="px-1.5 pt-1 text-xs text-muted-foreground">
                  {stack.name}
                </p>
                {stack.list}
              </PopoverContent>
            </Popover>
          )}
          {github}
          {diff && diff.changedFiles > 0 && (
            <DiffButtonView {...diff} words={false} />
          )}
        </div>
      </div>
    </>
  );
}

// The branch's width is read off its name (scrollWidth is the full text even
// while cut off), so hiding the base doesn't change the answer and the line
// never flips back and forth.
function useBaseFits(
  lineRef: React.RefObject<HTMLElement | null>,
  branchRef: React.RefObject<HTMLElement | null>,
  // A rename or a change to the branch's buttons resizes nothing observed.
  branchKey: string | undefined,
): boolean {
  const [fits, setFits] = useState(true);
  const baseMin = useRef(0);
  useLayoutEffect(() => {
    const line = lineRef.current;
    const branch = branchRef.current;
    if (!line || !branch) return;
    const check = () => {
      const gap = parseFloat(getComputedStyle(line).columnGap) || 0;
      const base = line.querySelector<HTMLElement>("[data-pr-base]");
      const arrow = base?.nextElementSibling;
      if (base && arrow instanceof Element) {
        baseMin.current =
          (parseFloat(getComputedStyle(base).minWidth) || 0) +
          arrow.getBoundingClientRect().width +
          gap * 2 +
          // Widths that round.
          2;
      }
      // Absent while the rename field stands in, and then the answer holds.
      const name = branch.querySelector<HTMLElement>("[data-branch-name]");
      const row = name?.parentElement;
      if (!name || !row) return;
      const controls = row.scrollWidth - name.clientWidth;
      const needed = name.scrollWidth + controls;
      setFits(needed + baseMin.current <= line.clientWidth);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(line);
    observer.observe(branch);
    return () => observer.disconnect();
  }, [lineRef, branchRef, branchKey]);
  return fits;
}

export function UntitledHeaderView({
  branchTitle,
  github,
}: {
  branchTitle: ReactNode;
  github?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3">
      {branchTitle}
      {github}
    </div>
  );
}
