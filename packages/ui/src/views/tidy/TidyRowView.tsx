import { BranchLabel } from "../../primitives/branch-label.tsx";
import { Checkbox } from "../../primitives/checkbox.tsx";
import {
  RowStatusBadge,
  type RowStatus,
} from "../../primitives/row-status.tsx";
import { RowTag } from "../../primitives/row-tag.tsx";
import { Skeleton } from "../../primitives/skeleton.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { InlineError } from "../../primitives/inline-error.tsx";
import { useNow } from "../../hooks/useNow.ts";
import { formatBytes } from "../../lib/formatBytes.ts";
import { formatRelativeTime } from "../../lib/relativeTime.ts";
import { cn } from "../../lib/utils.ts";
import type { WorktreeDiskUsage } from "@shigomori/contracts/schemas";
import type { TidyEntry } from "./tidyModel.ts";
import type { ReactNode } from "react";
import { TidyEntryTitleView } from "./TidyEntryTitleView.tsx";

interface TidyRowProps {
  entry: TidyEntry;
  checked: boolean;
  status: RowStatus;
  disabled: boolean;
  onToggle: () => void;
  // Two repos can both hold a "misty-otter", so a bare directory name isn't an
  // identity.
  showProject: boolean;
  icon: ReactNode;
}

// A <label> around a native checkbox: doubutsu.css hangs its row-hover stripe
// off that shape.
export function TidyRowView({
  entry,
  checked,
  status,
  disabled,
  onToggle,
  showProject,
  icon,
}: TidyRowProps) {
  const {
    worktree,
    project,
    verdict,
    disk,
    diskFailed,
    ageAt,
    lastActivityAt,
  } = entry;
  const now = useNow();
  const interactive = !disabled && status.kind !== "done";
  const ageTip =
    ageAt !== null
      ? `Last commit ${new Date(ageAt).toLocaleString()}`
      : undefined;
  // Only for files touched past the last commit: otherwise it just restates
  // the commit date.
  const editedSince =
    ageAt !== null &&
    lastActivityAt !== null &&
    lastActivityAt - ageAt > 60 * 60 * 1000
      ? lastActivityAt
      : null;

  return (
    <label
      data-tick-drag
      className={cn(
        "group flex items-start gap-3 px-3 py-3 text-sm",
        disabled && "opacity-70",
        interactive && "cursor-pointer transition-colors hover:bg-accent/60",
      )}
    >
      <Checkbox
        checked={checked}
        onCheckedChange={onToggle}
        disabled={!interactive}
        aria-label={`Select ${project.name} / ${worktree.name}`}
        className="mt-1"
      />

      {/* Each line gives up only the width its own figure takes, so a phone
          keeps the worktree's name. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-3">
          <TidyEntryTitleView
            entry={entry}
            showProject={showProject}
            icon={icon}
          >
            {worktree.isExternal && <RowTag>External</RowTag>}
            {/* Hidden from the sidebar by default, which is how one gets forgotten on disk. */}
            {worktree.shelved && <RowTag>Shelved</RowTag>}
          </TidyEntryTitleView>
          <div className="flex h-[1lh] shrink-0 items-center gap-2">
            <RowStatusBadge
              status={status}
              labels={{
                running: "Deleting",
                done: "Deleted",
                error: "Delete failed",
              }}
            />
            {disk ? (
              <DiskFigure disk={disk} />
            ) : diskFailed ? (
              <SimpleTooltip tip="Couldn't measure this worktree">
                <span className="text-muted-foreground">&mdash;</span>
              </SimpleTooltip>
            ) : (
              <Skeleton className="h-4 w-14" />
            )}
          </div>
        </div>

        <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
          <SimpleTooltip
            whenTruncated
            tip={
              <BranchLabel
                branch={worktree.branch}
                detached={worktree.detached}
                rebasing={worktree.rebasing}
              />
            }
          >
            <span className="truncate font-mono select-text">
              <BranchLabel
                branch={worktree.branch}
                detached={worktree.detached}
                rebasing={worktree.rebasing}
              />
            </span>
          </SimpleTooltip>
          <SimpleTooltip tip={ageTip}>
            <span className="shrink-0">
              {ageAt !== null
                ? `Committed ${formatRelativeTime(ageAt, now)}`
                : "No commits"}
            </span>
          </SimpleTooltip>
        </div>

        <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
          <p className="wrap-anywhere">{verdict.reason}</p>
          {editedSince !== null && (
            <SimpleTooltip
              tip={`Files changed ${new Date(editedSince).toLocaleString()}`}
            >
              <span className="shrink-0">
                Edited {formatRelativeTime(editedSince, now)}
              </span>
            </SimpleTooltip>
          )}
        </div>
        {status.kind === "error" && (
          <InlineError
            message={status.message}
            title="Couldn't tidy the worktree"
            className="text-xs text-destructive"
          />
        )}
      </div>
    </label>
  );
}

function DiskFigure({ disk }: { disk: WorktreeDiskUsage }) {
  const figure = (
    <span className="tabular-nums">
      {disk.partial ? "~" : ""}
      {formatBytes(disk.reclaimableBytes)}
    </span>
  );
  if (disk.bytes <= disk.reclaimableBytes) return figure;
  return (
    <SimpleTooltip tip={`Apparent size ${formatBytes(disk.bytes)}`}>
      {figure}
    </SimpleTooltip>
  );
}
