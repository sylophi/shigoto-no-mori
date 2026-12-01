import type { ComponentProps, ReactNode } from "react";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";
import { RelativeDate } from "../../../primitives/relative-date.tsx";
import {
  worktreeLastActivityAt,
  type Project,
  type PullRequest,
  type Worktree,
} from "@shigomori/contracts/schemas";
import type { StackPosition } from "@shigomori/contracts/pullRequestStack";
import { ActivityIconView } from "../ActivityIconView.tsx";
import { TerminalMarkView } from "../TerminalMarkView.tsx";
import {
  DeviceBadgeView,
  MirrorBadgeView,
  type SidebarDeviceBadge,
} from "../DeviceBadgeView.tsx";
import { activityMark, type WorktreeRowLook } from "../rowLook.ts";
import type { InboxShelf } from "../sidebarRow.ts";
import type { WorktreeEntry } from "../WorktreeEntryView.tsx";
import { WorktreeEntryView } from "../WorktreeEntryView.tsx";

export interface InboxRowProps {
  worktree: Worktree;
  project: Project;
  pr: PullRequest | undefined;
  stack: StackPosition | null;
  device: SidebarDeviceBadge | undefined;
  mirror?: SidebarDeviceBadge;
  mirrorWorktreeId?: string;
  shelf: InboxShelf | null;
}

export function InboxRowView({
  worktree,
  project,
  pr,
  stack,
  device,
  mirror,
  shelf,
  entry,
  projectIcon,
  ...button
}: Omit<InboxRowProps, "mirrorWorktreeId"> & {
  entry: WorktreeEntry;
  projectIcon: ReactNode;
} & Omit<ComponentProps<"button">, "children">) {
  const { marks } = entry;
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
      context={
        <div className="flex min-w-0 items-center gap-1.5 text-3xs text-muted-foreground">
          {projectIcon}
          <SimpleTooltip whenTruncated tip={project.name}>
            <span className="min-w-0 truncate font-medium">{project.name}</span>
          </SimpleTooltip>
          {device && marks.worktreeDevices && (
            <DeviceBadgeView badge={device} />
          )}
          {mirror && (
            <MirrorBadgeView
              mirror={mirror}
              showBadge={marks.worktreeDevices}
            />
          )}
          <TrailingSlot worktree={worktree} look={entry.look} />
        </div>
      }
    />
  );
}

function TrailingSlot({
  worktree,
  look,
}: {
  worktree: Worktree;
  look: WorktreeRowLook;
}) {
  const mark = activityMark(look);
  const activityAt = worktreeLastActivityAt(worktree);

  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      {look.terminal && !look.isDeleting && (
        <TerminalMarkView mark={look.terminal} />
      )}
      {mark ? (
        <ActivityIconView kind={mark} />
      ) : (
        <span className="tabular">
          {activityAt > 0 ? <RelativeDate date={activityAt} /> : "no activity"}
        </span>
      )}
    </span>
  );
}
