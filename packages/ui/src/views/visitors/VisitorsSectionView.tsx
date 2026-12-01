import { type ReactNode, useRef } from "react";
import { FoldVertical, RotateCcw } from "lucide-react";
import { VillagerFaceView } from "../shared/VillagerSaysView.tsx";
import { DialogueFrameView } from "../villagers/VillagerDialogueView.tsx";
import { TypedWordsView } from "../villagers/TypedWordsView.tsx";
import { ChipButton } from "../../primitives/chip-button.tsx";
import { ConfirmDestructiveButton } from "../../primitives/confirm-destructive-button.tsx";
import {
  SectionHeading,
  SectionIntro,
} from "../../primitives/section-heading.tsx";
import { SegmentedControl } from "../../primitives/segmented-control.tsx";
import { Skeleton } from "../../primitives/skeleton.tsx";
import { cn } from "../../lib/utils.ts";
import type { VisitorSort } from "../../lib/villagers/visitors.ts";
import { AlbumProgressView } from "./AlbumProgressView.tsx";
import { ALBUM_GRID, ALBUM_SLOT } from "./VisitorStickerView.tsx";

const SORT_OPTIONS = [
  { value: "visits", label: "Most visits" },
  { value: "recent", label: "Recent" },
  { value: "name", label: "Name" },
] as const satisfies readonly { value: VisitorSort; label: string }[];

export function VisitorsSectionView({
  metTotal,
  guestBook,
  sort,
  onSort,
  folding,
  everyone,
  onToggleEveryone,
  sections,
  startOver,
}: {
  metTotal: number;
  guestBook: ReactNode;
  sort: VisitorSort;
  onSort: (sort: VisitorSort) => void;
  folding: boolean;
  everyone: boolean;
  onToggleEveryone: () => void;
  sections: ReactNode;
  startOver: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-8">
      {guestBook}
      {(metTotal > 0 || folding) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Only who has visited is sorted: the rest go by name. */}
          {metTotal > 0 && (
            <SegmentedControl
              aria-label="Sort"
              value={sort}
              onChange={onSort}
              options={SORT_OPTIONS}
              optionClassName="px-2.5 py-1 text-xs"
            />
          )}
          {folding && (
            <ChipButton
              aria-pressed={everyone}
              onClick={onToggleEveryone}
              className="ml-auto"
            >
              {everyone ? "Hide who hasn't visited" : "Show who hasn't visited"}
            </ChipButton>
          )}
        </div>
      )}
      {sections}
      {metTotal > 0 && startOver}
    </div>
  );
}

// Takes a second click: the visits can't be counted again.
export function StartOverView({
  armed,
  onReset,
}: {
  armed: boolean;
  onReset: () => void;
}) {
  return (
    <SectionIntro
      title="Start over"
      action={
        <ConfirmDestructiveButton
          armed={armed}
          pending={false}
          pendingLabel=""
          idleLabel="Reset the guest book"
          icon={<RotateCcw aria-hidden className="size-3.5" />}
          onClick={onReset}
        />
      }
    >
      Clears every visit. Villagers living here now won't sign again, only the
      ones who move in next.
    </SectionIntro>
  );
}

export function AlbumSectionView({
  title,
  total,
  met,
  open,
  onOpen,
  slots,
}: {
  title: string;
  total: number;
  met: number;
  // Null in a section that doesn't fold.
  open: boolean | null;
  onOpen: (open: boolean) => void;
  slots: ReactNode[];
}) {
  const heading = useRef<HTMLDivElement>(null);
  if (total === 0) return null;
  const unmet = total - met;
  // Folded from the foot of a long section, the page would be left past it.
  const fold = () => {
    onOpen(false);
    requestAnimationFrame(() => {
      if (heading.current) revealAbove(heading.current);
    });
  };
  return (
    <section className="flex flex-col gap-3">
      <div ref={heading} className="flex items-center gap-3">
        <SectionHeading>{title}</SectionHeading>
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          {met} of {total}
        </span>
        <AlbumProgressView
          met={met}
          total={total}
          label={`${title} met`}
          className="h-1.5 max-w-40 flex-1"
        />
        {open === true && (
          <ChipButton className="ml-auto" onClick={fold}>
            <FoldVertical aria-hidden className="size-3.5" />
            Fold away
          </ChipButton>
        )}
      </div>
      <div className={ALBUM_GRID}>
        {slots}
        {open !== null && (
          <button
            type="button"
            aria-expanded={open}
            onClick={open ? fold : () => onOpen(true)}
            className={cn(
              ALBUM_SLOT,
              "flex flex-col items-center justify-center gap-1 rounded-2xl bg-muted/60 px-3 text-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            )}
          >
            {open ? (
              <>
                <FoldVertical aria-hidden className="size-6" />
                <span className="text-xs font-medium">Fold away</span>
              </>
            ) : (
              <>
                <span className="text-lg font-black tabular-nums">
                  +{unmet}
                </span>
                <span className="text-xs font-medium">still to meet</span>
              </>
            )}
          </button>
        )}
      </div>
    </section>
  );
}

// Not scrollIntoView, which would scroll every ancestor, the settings page's
// own frame too.
function revealAbove(element: HTMLElement) {
  let pane = element.parentElement;
  while (
    pane &&
    !(
      pane.scrollHeight > pane.clientHeight &&
      /auto|scroll/.test(
        pane.ownerDocument.defaultView?.getComputedStyle(pane).overflowY ?? "",
      )
    )
  ) {
    pane = pane.parentElement;
  }
  if (!pane) return;
  const gap = element.getBoundingClientRect().top - 16;
  const top = pane.getBoundingClientRect().top;
  if (gap < top) pane.scrollTop -= top - gap;
}

const NOBODY_YET =
  "Nobody has signed the guest book yet! Make a worktree named after a villager, and they'll come by to visit.";

export function NobodyYetView({ face }: { face: string | null }) {
  return (
    <DialogueFrameView name="Isabelle" color={null} className="max-w-xl">
      {face !== null && (
        <VillagerFaceView face={face} className="size-10 shrink-0" />
      )}
      <p className="min-w-0 flex-1 text-sm leading-snug font-medium">
        <TypedWordsView words={NOBODY_YET} />
      </p>
    </DialogueFrameView>
  );
}

export function AlbumSkeletonView() {
  return (
    <div className="flex flex-col gap-8">
      <Skeleton className="h-52 rounded-[22px]" />
      <div className={ALBUM_GRID}>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className={cn(ALBUM_SLOT, "rounded-2xl")} />
        ))}
      </div>
    </div>
  );
}
