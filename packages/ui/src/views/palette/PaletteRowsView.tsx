import { Kbd } from "../../primitives/kbd.tsx";
import { RowTag } from "../../primitives/row-tag.tsx";
import { Fragment, type ReactNode } from "react";
import { GitBranch, Loader2, Plus } from "lucide-react";
import { BranchLabel } from "../../primitives/branch-label.tsx";
import {
  DeviceBadgeView,
  MirrorBadgeView,
} from "../sidebar/DeviceBadgeView.tsx";
import { ownerOf, SHELF_LABELS } from "../sidebar/sidebarRow.ts";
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
  showBadge,
  icon,
  kindIcon,
}: {
  entry: PaletteEntry;
  query: string;
  now: number;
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
          <DetailView>
            <HighlightView text={project.name} query={query} />
            {worktree.name !== project.name && (
              <>
                <SlashView />
                <HighlightView text={worktree.name} query={query} />
              </>
            )}
          </DetailView>
          {title !== null && !worktree.detached && (
            <DetailView
              icon={<GitBranch aria-hidden className="size-2.5 shrink-0" />}
            >
              <span className="font-mono">
                <HighlightView text={worktree.branch} query={query} />
              </span>
            </DetailView>
          )}
        </>
      }
      time={activeAt > 0 ? formatRelativeTime(activeAt, now) : ""}
    >
      {entry.shelf && <RowTag>{SHELF_LABELS[entry.shelf]}</RowTag>}
      <PullRequestPillView pr={pr} />
      <StatusIndicatorView worktree={worktree} />
      {/* The shelf's tag says the other kinds. */}
      {(worktree.isPrimary || worktree.isExternal) && kindIcon}
      {device && <DeviceBadgeView badge={device} />}
      {mirror && <MirrorBadgeView mirror={mirror} showBadge={showBadge} />}
    </PaletteRowLayoutView>
  );
}

// Beside its owner, so a query naming the owner shows why it is listed.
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
      title={
        <>
          {owner && (
            <span className="text-muted-foreground">
              <HighlightView text={owner.name} query={query} />
              <SlashView />
            </span>
          )}
          <HighlightView text={project.name} query={query} />
        </>
      }
      detail={
        <DetailView>
          {worktreeCount > 0
            ? pluralize(worktreeCount, "worktree")
            : "No worktrees"}
          {deviceCount > 1 && ` on ${deviceCount} devices`}
        </DetailView>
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
      detail={page.parent && <DetailView>{page.parent}</DetailView>}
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
      detail={
        <DetailView>
          {`in ${projectName}${base ? `, from ${base}` : ""}`}
        </DetailView>
      }
    />
  );
}

function PaletteRowLayoutView({
  icon,
  title,
  detail,
  time,
  dim,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  // A column down the list's edge, held open by "" where there is no time.
  time?: string;
  dim?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2",
        // A phone fits these beside the text only by cutting the title off.
        time !== undefined && "phone:flex-wrap phone:gap-y-1",
        dim && "opacity-60",
      )}
    >
      {icon}
      <div className="flex min-w-0 flex-1 flex-col">
        <SimpleTooltip whenTruncated lazy tip={title}>
          <span className="truncate text-xs">{title}</span>
        </SimpleTooltip>
        {detail && (
          <span className="flex min-w-0 items-baseline gap-2.5 text-3xs text-muted-foreground">
            {detail}
          </span>
        )}
      </div>
      <div
        className={cn(
          "flex shrink-0 items-center gap-2 empty:hidden",
          time !== undefined && "phone:w-full phone:flex-wrap phone:pl-6",
        )}
      >
        {children}
        {time !== undefined && (
          <span className="w-11 shrink-0 text-right text-3xs text-muted-foreground tabular-nums phone:ml-auto">
            {time}
          </span>
        )}
      </div>
    </div>
  );
}

function DetailView({
  icon,
  children,
}: {
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      {icon}
      <SimpleTooltip whenTruncated lazy tip={children}>
        <span className="self-baseline truncate">{children}</span>
      </SimpleTooltip>
    </span>
  );
}

function SlashView() {
  return (
    <span aria-hidden className="px-1 text-muted-foreground/60">
      /
    </span>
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
