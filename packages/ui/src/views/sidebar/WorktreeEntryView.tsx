import type { ComponentProps, ReactNode } from "react";
import { mergeProps } from "@base-ui/react/merge-props";
import { opensOnPress, warmOnRest } from "../../lib/pointerIntent.ts";
import { cn } from "../../lib/utils.ts";
import { worktreeTitle } from "../../lib/worktreeTitle.ts";
import { BranchLabel } from "../../primitives/branch-label.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { VillagerFaceView } from "../shared/VillagerSaysView.tsx";
import { WorktreeKindIconView } from "../shared/WorktreeKindIconView.tsx";
import { BirthdayBadgeView } from "../villagers/BirthdayBadgeView.tsx";
import type { Resident } from "../../lib/villagerVoice.ts";
import type { StackPosition } from "@shigomori/contracts/pullRequestStack";
import type { PullRequest, Worktree } from "@shigomori/contracts/schemas";
import { ActivityIconView } from "./ActivityIconView.tsx";
import { AgentWaitingMarkView } from "./AgentWaitingMarkView.tsx";
import {
  DeviceBadgeView,
  MirrorBadgeView,
  type SidebarDeviceBadge,
} from "./DeviceBadgeView.tsx";
import { ForwardMarkView } from "./ForwardMarkView.tsx";
import { PullRequestPillView } from "./PullRequestPillView.tsx";
import type { InboxShelf } from "./sidebarRow.ts";
import {
  ChangedFilesPillView,
  RemoteSyncPillView,
} from "./StatusIndicatorView.tsx";
import { activityMark, type WorktreeRowLook } from "./rowLook.ts";
import { TerminalMarkView } from "./TerminalMarkView.tsx";

export interface SidebarMarks {
  terrier: boolean;
  worktreeDevices: boolean;
  projectDevices: boolean;
  agentsWaiting: boolean;
}

export interface WorktreeEntry {
  look: WorktreeRowLook;
  open: () => void;
  warm: () => void;
  resident: Resident | null;
  forwardTip: string | undefined;
  marks: SidebarMarks;
}

interface WorktreeEntryProps extends ComponentProps<"button"> {
  worktree: Worktree;
  pr: PullRequest | undefined;
  stack: StackPosition | null;
  hideStackPosition?: boolean;
  device: SidebarDeviceBadge | undefined;
  mirror: SidebarDeviceBadge | undefined;
  entry: WorktreeEntry;
  shelf: InboxShelf | null;
  context?: ReactNode;
}

export function WorktreeEntryView({
  worktree,
  pr,
  stack,
  hideStackPosition,
  device,
  mirror,
  entry,
  shelf,
  context,
  className,
  children,
  ...button
}: WorktreeEntryProps) {
  const { look, open, warm, resident, forwardTip, marks } = entry;
  const { isSelected, isDeleting } = look;
  const inline = context === undefined;
  const mark = inline ? activityMark(look) : null;
  const title = worktreeTitle(worktree, pr);
  return (
    <button
      type="button"
      {...mergeProps<"button">(button, opensOnPress(open), warmOnRest(warm))}
      className={cn(
        "relative flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left",
        "focus-visible:outline-2 focus-visible:outline-ring",
        isSelected
          ? "bg-accent text-accent-foreground"
          : "hover:bg-accent/60 data-popup-open:bg-accent/60",
        isDeleting
          ? "opacity-50"
          : device && !device.reachable
            ? "opacity-60"
            : shelf !== null &&
              shelf !== "merged" &&
              !isSelected &&
              "opacity-70",
        className,
      )}
    >
      {children}
      {context}
      <SimpleTooltip
        whenTruncated
        tip={title ?? worktree.rebasing ?? worktree.branch}
      >
        <span
          className={cn(
            "truncate text-xs",
            title === null && "font-mono",
            isSelected && "font-medium",
          )}
        >
          {title ?? (
            <BranchLabel
              branch={worktree.branch}
              detached={worktree.detached}
              rebasing={worktree.rebasing}
            />
          )}
        </span>
      </SimpleTooltip>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-3xs text-muted-foreground/70">
        {/* Omit min-w-0 so the pills wrap at EntryName's minimum width. */}
        <span className="flex flex-1 items-center gap-1">
          <EntryName worktree={worktree} resident={resident} />
          {/* Negative vertical margin keeps the taller device badge from inflating row height. */}
          <span className="-my-1 inline-flex shrink-0 items-center gap-1">
            {forwardTip !== undefined && <ForwardMarkView tip={forwardTip} />}
            {inline && mirror && (
              <MirrorBadgeView
                mirror={mirror}
                showBadge={marks.worktreeDevices}
              />
            )}
            {inline && device && marks.worktreeDevices && (
              <DeviceBadgeView badge={device} />
            )}
          </span>
        </span>
        <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 empty:hidden">
          {marks.agentsWaiting && <AgentWaitingMarkView worktree={worktree} />}
          {mark && <ActivityIconView kind={mark} />}
          {!(inline && isDeleting) && (
            <>
              {inline && look.terminal && (
                <TerminalMarkView mark={look.terminal} />
              )}
              <ChangedFilesPillView worktree={worktree} />
              <RemoteSyncPillView worktree={worktree} />
              <PullRequestPillView
                pr={pr}
                stack={stack}
                hidePosition={hideStackPosition}
              />
            </>
          )}
        </span>
      </span>
    </button>
  );
}

function EntryName({
  worktree,
  resident,
}: {
  worktree: Worktree;
  resident: Resident | null;
}) {
  return (
    <>
      {(worktree.isPrimary || worktree.isExternal) && (
        <WorktreeKindIconView worktree={worktree} allowAgentWorking={false} />
      )}
      {resident?.face && (
        <VillagerFaceView
          face={resident.face}
          tint={false}
          className="-my-0.5 size-3.5"
        />
      )}
      {/* w-8 sets the minimum width where the row wraps its pills. */}
      <SimpleTooltip whenTruncated tip={worktree.name}>
        <span className="w-8 max-w-fit grow truncate">{worktree.name}</span>
      </SimpleTooltip>
      <BirthdayBadgeView resident={resident} />
    </>
  );
}
