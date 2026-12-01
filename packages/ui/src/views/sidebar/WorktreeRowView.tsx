import type { ComponentProps } from "react";
import { describePullRequest } from "../../lib/pullRequest.ts";
import { cn } from "../../lib/utils.ts";
import { TONE_MARK } from "../../primitives/status-dot.tsx";
import type { SidebarDeviceBadge } from "./DeviceBadgeView.tsx";
import type { GroupShelf } from "./sidebarRow.ts";
import type { PullRequest, Worktree } from "@shigomori/contracts/schemas";
import type {
  StackPosition,
  StackRail,
} from "@shigomori/contracts/pullRequestStack";
import type { WorktreeEntry } from "./WorktreeEntryView.tsx";
import { WorktreeEntryView } from "./WorktreeEntryView.tsx";

export interface WorktreeRowProps {
  worktree: Worktree;
  device?: SidebarDeviceBadge;
  // The row then stands for both copies.
  mirror?: SidebarDeviceBadge;
  mirrorWorktreeId?: string;
  pr: PullRequest | undefined;
  stack: StackPosition | null;
  stackRail?: StackRail;
  shelf: GroupShelf | null;
}

// The rail is filled strips rather than a border, since doubutsu clears
// every border color. Its text size is the title's, so `lh` is the title
// line's height.
const RAIL_STOP_Y = "top-[calc(--spacing(1.5)+0.5lh)]";

function StackRailMark({
  rail,
  pr,
}: {
  rail: StackRail | undefined;
  pr: PullRequest | undefined;
}) {
  if (!rail) return null;
  const tone = pr ? describePullRequest(pr).tone : "slate";
  return (
    <span aria-hidden className="absolute inset-y-0 -left-2 text-xs">
      {/* Pieces meet under a stop: rows sit on fractional pixels, and pieces
          meeting in the open would show a seam. Whole pixels, since a line
          off the grid blurs or snaps to another width. */}
      {!rail.last && (
        <span
          className={cn(
            "absolute left-0 h-[calc(100%+var(--row-gap,0px))] w-px bg-muted-foreground/45",
            RAIL_STOP_Y,
          )}
        />
      )}
      {/* Margins, not a translate: Chrome can snap a translated layer to a
          whole pixel. An odd size, so the stop and the 1px line share a
          center. */}
      <span
        className={cn(
          "absolute left-[0.5px] -mt-(--stop-r) -ml-(--stop-r) size-1.25 rounded-full bg-current [--stop-r:--spacing(0.625)]",
          RAIL_STOP_Y,
          TONE_MARK[tone],
        )}
      />
    </span>
  );
}

export function WorktreeRowView({
  worktree,
  device,
  mirror,
  pr,
  stack,
  stackRail,
  shelf,
  entry,
  ...button
}: Omit<WorktreeRowProps, "mirrorWorktreeId"> & {
  entry: WorktreeEntry;
} & Omit<ComponentProps<"button">, "children">) {
  return (
    <WorktreeEntryView
      {...button}
      worktree={worktree}
      pr={pr}
      stack={stack}
      device={device}
      mirror={mirror}
      entry={entry}
      shelf={shelf}
      hideStackPosition={stackRail?.whole}
      className={cn(stackRail && "ml-4.5 w-[calc(100%-var(--spacing)*4.5)]")}
    >
      <StackRailMark rail={stackRail} pr={pr} />
    </WorktreeEntryView>
  );
}
