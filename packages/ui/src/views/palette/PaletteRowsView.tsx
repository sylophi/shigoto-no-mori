import { Kbd } from "../../primitives/kbd.tsx";
import { Fragment, type ReactNode } from "react";
import { Loader2, Plus } from "lucide-react";
import { BranchLabel } from "../../primitives/branch-label.tsx";
import {
  DeviceBadgeView,
  MirrorBadgeView,
} from "../sidebar/DeviceBadgeView.tsx";
import { ownerOf } from "../sidebar/sidebarRow.ts";
import { PullRequestPillView } from "../sidebar/PullRequestPillView.tsx";
import { StatusIndicatorView } from "../sidebar/StatusIndicatorView.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { matchPositions } from "../../lib/fuzzyMatch.ts";
import { formatRelativeTime } from "../../lib/relativeTime.ts";
import { pluralize } from "@shigomori/contracts/words";
import { cn } from "../../lib/utils.ts";
import { worktreeTitle } from "../../lib/worktreeTitle.ts";
import { worktreeLastActivityAt } from "@shigomori/contracts/schemas";
import type {
  PaletteEntry,
  PalettePage,
  PaletteProject,
} from "./paletteEntries.ts";

export function WorktreeRowView({
  entry,
  query,
  now,
  status,
  showBadge,
  icon,
  kindIcon,
}: {
  entry: PaletteEntry;
  query: string;
  now: number;
  status: string | undefined;
  showBadge: boolean;
  icon: ReactNode;
  kindIcon: ReactNode;
}) {
  const { worktree, project, device, mirror, pr } = entry;

  const activeAt = worktreeLastActivityAt(worktree);
  const title = worktreeTitle(worktree, pr);

  return (
    <PaletteRowLayoutView
      dim={device !== undefined && !device.reachable}
      icon={icon}
      title={
        title !== null ? (
          <HighlightView text={title} query={query} />
        ) : (
          <span className="font-mono">
            {worktree.detached ? (
              <BranchLabel
                branch={worktree.branch}
                detached
                rebasing={worktree.rebasing}
              />
            ) : (
              <HighlightView text={worktree.branch} query={query} />
            )}
          </span>
        )
      }
      detail={
        <>
          <HighlightView text={project.name} query={query} /> ·{" "}
          {title !== null && !worktree.detached && (
            <>
              <span className="font-mono">
                <HighlightView text={worktree.branch} query={query} />
              </span>{" "}
              ·{" "}
            </>
          )}
          <HighlightView text={worktree.name} query={query} />
          {activeAt > 0 && ` · ${formatRelativeTime(activeAt, now)}`}
        </>
      }
      status={status && ` · ${status}`}
    >
      <PullRequestPillView pr={pr} />
      <StatusIndicatorView worktree={worktree} />
      {kindIcon}
      {device && <DeviceBadgeView badge={device} />}
      {mirror && <MirrorBadgeView mirror={mirror} showBadge={showBadge} />}
    </PaletteRowLayoutView>
  );
}

// Under its owner, so a query naming the owner shows why it is listed.
export function ProjectRowView({
  item,
  query,
  icon,
}: {
  item: PaletteProject;
  query: string;
  icon: ReactNode;
}) {
  const { project, device, worktreeCount, deviceCount } = item;
  const owner = ownerOf(project);
  return (
    <PaletteRowLayoutView
      dim={device !== undefined && !device.reachable}
      icon={icon}
      title={<HighlightView text={project.name} query={query} />}
      detail={
        <>
          {owner && (
            <>
              <HighlightView text={owner.name} query={query} /> ·{" "}
            </>
          )}
          {worktreeCount > 0
            ? pluralize(worktreeCount, "worktree")
            : "No worktrees"}
          {deviceCount > 1 && ` on ${deviceCount} devices`}
        </>
      }
    >
      {device && <DeviceBadgeView badge={device} />}
    </PaletteRowLayoutView>
  );
}

export function PageRowView({
  page,
  query,
}: {
  page: PalettePage;
  query: string;
}) {
  const Icon = page.icon;
  return (
    <PaletteRowLayoutView
      icon={
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      }
      title={<HighlightView text={page.label} query={query} />}
      detail={page.parent}
    >
      {page.keys && <Kbd className="shrink-0">{page.keys}</Kbd>}
    </PaletteRowLayoutView>
  );
}

export function CreateRowView({
  branch,
  projectName,
  base,
  creating,
}: {
  branch: string;
  projectName: string;
  base: string | undefined;
  creating: boolean;
}) {
  const Icon = creating ? Loader2 : Plus;
  return (
    <PaletteRowLayoutView
      icon={
        <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
          <Icon
            aria-hidden
            className={cn("size-3", creating && "animate-spin")}
          />
        </span>
      }
      title={
        <>
          {creating ? "Creating " : "New worktree "}
          <span className="font-mono">{branch}</span>
        </>
      }
      detail={`in ${projectName}${base ? `, from ${base}` : ""}`}
    />
  );
}

function PaletteRowLayoutView({
  icon,
  title,
  detail,
  status,
  dim,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  // Ends the detail line, kept whole when the rest of it truncates.
  status?: string;
  dim?: boolean;
  children?: ReactNode;
}) {
  // Only a row with a status sets the detail in a line with it. Without
  // one the detail stays one run of text.
  const detailLine = (className: string) => (
    <SimpleTooltip whenTruncated lazy tip={detail}>
      <span className={cn("truncate", className)}>{detail}</span>
    </SimpleTooltip>
  );
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2",
        dim && "opacity-60",
      )}
    >
      {icon}
      <div className="flex min-w-0 flex-1 flex-col">
        <SimpleTooltip whenTruncated lazy tip={title}>
          <span className="truncate text-xs">{title}</span>
        </SimpleTooltip>
        {detail &&
          (status ? (
            <span className="flex min-w-0 text-3xs text-muted-foreground">
              {detailLine("")}
              <span className="shrink-0 whitespace-pre">{status}</span>
            </span>
          ) : (
            detailLine("text-3xs text-muted-foreground")
          ))}
      </div>
      {children}
    </div>
  );
}

function HighlightView({ text, query }: { text: string; query: string }) {
  const positions = matchPositions(query, text);
  if (!positions) return text;
  const marked = new Set(positions);
  const runs: { start: number; text: string; marked: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = runs.at(-1);
    if (last && last.marked === marked.has(i)) last.text += text[i];
    else runs.push({ start: i, text: text[i] ?? "", marked: marked.has(i) });
  }
  return runs.map((run) =>
    run.marked ? (
      <mark
        key={run.start}
        className="bg-transparent font-semibold text-current underline decoration-primary/70 decoration-2 underline-offset-2"
      >
        {run.text}
      </mark>
    ) : (
      <Fragment key={run.start}>{run.text}</Fragment>
    ),
  );
}
