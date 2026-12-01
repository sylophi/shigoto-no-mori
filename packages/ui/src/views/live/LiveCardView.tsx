import type { ReactNode } from "react";
import {
  Cable,
  ChevronRight,
  ExternalLink as ExternalLinkIcon,
  FolderGit2,
  Loader2,
  Plus,
} from "lucide-react";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import { DeviceMarkView } from "../shared/DeviceGlyphView.tsx";
import { BranchLabel } from "../../primitives/branch-label.tsx";
import { ChipButton } from "../../primitives/chip-button.tsx";
import { ExternalLink } from "../../primitives/external-link.tsx";
import { Skeleton } from "../../primitives/skeleton.tsx";
import {
  StatusDot,
  TONE_TEXT,
  type StatusTone,
} from "../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";

export function DeviceHeadingView({
  icon,
  tone,
  name,
  status,
  summary,
}: {
  icon: DeviceIcon;
  tone: StatusTone;
  name: string;
  status: string;
  summary: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <DeviceMarkView icon={icon} tone={tone} />
      <SimpleTooltip whenTruncated tip={name}>
        <h2 className="truncate text-sm font-medium">{name}</h2>
      </SimpleTooltip>
      <span className={cn("shrink-0 text-xs", TONE_TEXT[tone])}>{status}</span>
      <span className="ml-auto min-w-0 text-xs text-muted-foreground tabular-nums">
        {summary}
      </span>
    </div>
  );
}

export function LiveCardView({
  header,
  ports,
  children,
}: {
  header: ReactNode;
  ports: ReactNode;
  children: ReactNode;
}) {
  return (
    <article
      data-slot="live-card"
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
    >
      {header}
      <ul className="flex flex-col gap-2">{children}</ul>
      {ports}
    </article>
  );
}

export interface WorktreeLinkProps {
  "aria-label": string;
  className: string;
  children: ReactNode;
}

export function LiveWorktreeHeaderView({
  icon,
  heading,
  subline,
  renderLink,
}: {
  icon: ReactNode | "unreachable" | "pending";
  heading:
    | {
        title: string | null;
        branch: string;
        detached: boolean;
        rebasing?: string | undefined;
      }
    | { note: string }
    | "pending";
  subline: string | null;
  renderLink: ((props: WorktreeLinkProps) => ReactNode) | null;
}) {
  const title = (
    <>
      {icon === "unreachable" ? (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <FolderGit2 aria-hidden className="size-4" />
        </span>
      ) : icon === "pending" ? (
        <Skeleton className="size-8 shrink-0 rounded-md" />
      ) : (
        icon
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        {heading === "pending" ? (
          <Skeleton className="h-4 w-36" />
        ) : "note" in heading ? (
          <span className="truncate text-sm text-muted-foreground italic">
            {heading.note}
          </span>
        ) : (
          <SimpleTooltip
            whenTruncated
            tip={heading.title ?? heading.rebasing ?? heading.branch}
          >
            <span
              className={cn(
                "truncate text-sm font-medium",
                heading.title === null && "font-mono",
              )}
            >
              {heading.title ?? (
                <BranchLabel
                  branch={heading.branch}
                  detached={heading.detached}
                  rebasing={heading.rebasing}
                  suffixClassName="text-xs"
                />
              )}
            </span>
          </SimpleTooltip>
        )}
        {subline === null ? (
          <Skeleton className="h-3 w-24" />
        ) : (
          <span className="truncate text-2xs text-muted-foreground">
            {subline}
          </span>
        )}
      </span>
    </>
  );
  const label =
    heading !== "pending" && !("note" in heading)
      ? (heading.title ?? heading.rebasing ?? heading.branch)
      : "";
  return (
    <div className="flex min-w-0 items-center gap-1">
      {renderLink ? (
        renderLink({
          "aria-label": `Open ${label}`,
          className:
            "group/open -m-1.5 flex min-w-0 flex-1 items-center gap-3 rounded-md p-1.5 transition-colors outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring",
          children: (
            <>
              {title}
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground/50 transition-colors group-hover/open:text-foreground"
              />
            </>
          ),
        })
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3">{title}</div>
      )}
    </div>
  );
}

export function LivePortsHeaderView() {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Cable aria-hidden className="size-4" />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">Forwarded ports</span>
        <span className="truncate text-2xs text-muted-foreground">
          Not tied to a worktree
        </span>
      </div>
    </div>
  );
}

export function PortsStripView({
  onAllPorts,
  dialog,
  children,
}: {
  onAllPorts: () => void;
  dialog: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      {children}
      <button
        type="button"
        onClick={onAllPorts}
        className="ml-auto rounded-sm transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        All ports
      </button>
      {dialog}
    </div>
  );
}

export function LocalhostPortView({
  port,
  label,
}: {
  port: number;
  label?: string;
}) {
  return (
    <span className="inline-flex">
      <ExternalLink
        href={`http://localhost:${port}`}
        errorTitle="Couldn't open the port"
        className="inline-flex items-center gap-1 rounded-sm no-underline outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ListeningDot />
        <PortText port={`localhost:${port}`} label={label} />
        <ExternalLinkIcon aria-hidden className="size-3" />
      </ExternalLink>
    </span>
  );
}

export function PeerPortView({
  port,
  label,
  pending,
  error,
  onForward,
}: {
  port: number;
  label?: string;
  pending: boolean;
  error: string | null | undefined;
  onForward: () => void;
}) {
  return (
    <SimpleTooltip tip={error}>
      <ChipButton
        disabled={pending}
        onClick={onForward}
        className={cn("py-0.5", error && "text-destructive")}
      >
        {pending ? (
          <Loader2 aria-hidden className="size-3 animate-spin" />
        ) : (
          <Plus aria-hidden className="size-3" />
        )}
        <PortText prefix="Forward" port={port} label={label} />
      </ChipButton>
    </SimpleTooltip>
  );
}

export function PortReadoutView({
  port,
  label,
}: {
  port: number;
  label?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <ListeningDot />
      <PortText port={port} label={label} />
    </span>
  );
}

// Keep mono and sans in one inline text run so they share a baseline instead of
// flex-centering separately.
function PortText({
  prefix,
  port,
  label,
}: {
  prefix?: string;
  port: number | string;
  label?: string;
}) {
  return (
    <span className="truncate">
      {prefix && <>{prefix} </>}
      <span className="font-mono">{port}</span>
      {label && <span className="text-muted-foreground"> {label}</span>}
    </span>
  );
}

function ListeningDot() {
  return (
    <SimpleTooltip tip="A server is listening">
      <StatusDot tone="emerald" />
    </SimpleTooltip>
  );
}
