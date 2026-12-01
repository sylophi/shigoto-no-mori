import {
  ArrowDown,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  FilePen,
  FileQuestionMark,
  GitPullRequest,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode, useId } from "react";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import type { PullRequestDetail, Worktree } from "@shigomori/contracts/schemas";
import { DeviceGlyphView } from "../../shared/DeviceGlyphView.tsx";
import { Button } from "../../../primitives/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../../primitives/dropdown-menu.tsx";
import { PathSpan } from "../../../primitives/path-span.tsx";
import { SectionHeading } from "../../../primitives/section-heading.tsx";
import { Skeleton } from "../../../primitives/skeleton.tsx";
import { Switch } from "../../../primitives/switch.tsx";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";
import { cn } from "../../../lib/utils.ts";
import type { LandingTarget } from "./pullSteps.ts";
import { DialogBody, DialogFooter } from "../../../primitives/dialog.tsx";
import type { DeviceTarget } from "../../../lib/deviceRoster.ts";

export type PeerTarget = DeviceTarget & {
  block: "offline" | "no-grant" | undefined;
  ready: boolean;
};

export type DestinationPick = {
  targets: PeerTarget[];
  pickedId: string | null;
  onPick: (deviceId: string) => void;
};

export function PullReviewStepView({
  link,
  source,
  destination,
  leaveOut,
  details,
  footer,
}: {
  link: "move" | "mirror";
  source: ReactNode;
  destination: ReactNode;
  leaveOut: ReactNode;
  details?: ReactNode;
  footer: ReactNode;
}) {
  const Link = link === "mirror" ? ArrowLeftRight : ArrowRight;
  return (
    <>
      <DialogBody>
        <div className="flex flex-col gap-6">
          <div className="relative grid overflow-hidden rounded-xl border border-border bg-card @min-[48rem]:grid-cols-2">
            {source}
            {destination}
            <span className="pointer-events-none absolute top-1/2 left-1/2 hidden size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground @min-[48rem]:flex">
              <Link
                aria-label={
                  link === "mirror" ? "kept in step both ways" : "moves to"
                }
                className="size-4"
              />
            </span>
          </div>

          <div
            className={cn(
              "grid gap-6",
              details !== undefined && "@min-[48rem]:grid-cols-2",
            )}
          >
            {leaveOut}
            {details !== undefined && (
              <div className="flex min-w-0 flex-col gap-6">{details}</div>
            )}
          </div>
        </div>
      </DialogBody>
      {footer}
    </>
  );
}

export function PullReviewFooterView({
  refusal,
  unpicked,
  waiting,
  blocked,
  idleNote,
  startLabel,
  onCancel,
  onStart,
}: {
  refusal: string | null;
  unpicked: boolean;
  waiting: boolean;
  blocked: string | null;
  idleNote: string;
  startLabel: string;
  onCancel: () => void;
  onStart: () => void;
}) {
  return (
    <DialogFooter
      note={
        refusal ??
        blocked ??
        (unpicked ? "Pick the device it goes to." : idleNote)
      }
    >
      <Button variant="ghost" size="sm" onClick={onCancel}>
        Cancel
      </Button>
      <Button
        size="sm"
        onClick={onStart}
        disabled={refusal !== null || waiting || unpicked}
      >
        {startLabel}
        <ArrowRight />
      </Button>
    </DialogFooter>
  );
}

function EndCard({
  heading,
  head,
  aside,
  children,
  foot,
}: {
  heading: string;
  head: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  foot?: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col border-border not-first:border-t @min-[48rem]:not-first:border-t-0 @min-[48rem]:not-first:border-l">
      <div className="flex flex-1 flex-col gap-1.5 px-5 py-4">
        <SectionHeading>{heading}</SectionHeading>
        <div className="flex items-center gap-2 pt-1 pb-1.5 text-sm">
          {head}
          <SimpleTooltip whenTruncated tip={aside}>
            <span className="ml-auto truncate text-xs text-muted-foreground">
              {aside}
            </span>
          </SimpleTooltip>
        </div>
        {children}
      </div>
      {foot}
    </section>
  );
}

function BranchLine({
  title,
  branch,
  folder,
  className,
}: {
  title: string | null;
  branch: string;
  folder: string | undefined;
  className?: string;
}) {
  const quiet = title !== null;
  return (
    <>
      {title !== null && (
        <SimpleTooltip whenTruncated tip={title}>
          <p className="min-w-0 truncate text-sm font-medium">{title}</p>
        </SimpleTooltip>
      )}
      <p
        className={cn(
          "flex min-w-0 flex-wrap items-baseline gap-x-2 font-mono",
          quiet && "text-muted-foreground",
          className,
        )}
      >
        <span
          className={
            quiet ? "text-xs text-foreground/80" : "text-sm font-semibold"
          }
        >
          {branch}
        </span>
        {folder !== undefined && (
          <span className="text-xs text-muted-foreground">{folder}</span>
        )}
      </p>
    </>
  );
}

function Fact({
  icon: Icon,
  children,
  className,
}: {
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <Icon aria-hidden className="size-3.5" />
      {children}
    </span>
  );
}

export function SourceCardView({
  heading,
  title,
  pr,
  worktree,
  projectName,
  sourceDeviceLabel,
  icon,
  home,
}: {
  heading: string;
  title: string | null;
  pr: PullRequestDetail | null | undefined;
  worktree: Worktree;
  projectName: string;
  sourceDeviceLabel: string;
  icon: DeviceIcon;
  home: string | null;
}) {
  const facts = [
    worktree.ahead > 0 && (
      <Fact key="ahead" icon={ArrowUp}>
        {worktree.ahead} ahead
      </Fact>
    ),
    worktree.behind > 0 && (
      <Fact key="behind" icon={ArrowDown}>
        {worktree.behind} behind
      </Fact>
    ),
    worktree.changedCount === null ? (
      <Fact
        key="dirty"
        icon={FileQuestionMark}
        className="text-amber-700 dark:text-amber-300"
      >
        couldn&apos;t read changes
      </Fact>
    ) : (
      worktree.changedCount > 0 && (
        <Fact
          key="dirty"
          icon={FilePen}
          className="text-amber-700 dark:text-amber-300"
        >
          {worktree.changedCount} uncommitted
        </Fact>
      )
    ),
    pr && (
      <Fact key="pr" icon={GitPullRequest}>
        #{pr.number}
      </Fact>
    ),
  ].filter(Boolean);
  return (
    <EndCard
      heading={heading}
      head={
        <>
          <DeviceGlyphView
            icon={icon}
            className="size-4 text-muted-foreground"
          />
          <span className="font-medium">{sourceDeviceLabel}</span>
        </>
      }
      aside={projectName}
    >
      <BranchLine
        title={title}
        branch={worktree.branch}
        folder={worktree.name}
      />
      <PathSpan
        path={worktree.path}
        home={home}
        className="min-w-0 truncate font-mono text-xs text-muted-foreground"
      />
      {facts.length > 0 && (
        <p className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5 text-xs text-muted-foreground tabular-nums">
          {facts}
        </p>
      )}
    </EndCard>
  );
}

export function DestinationCardView({
  heading,
  icon,
  deviceLabel,
  target,
  toPeer,
  setup,
  lines,
}: {
  heading: string;
  icon: DeviceIcon;
  deviceLabel: string;
  target: LandingTarget | null;
  toPeer: DestinationPick | undefined;
  setup: ReactNode;
  lines: ReactNode;
}) {
  return (
    <EndCard
      heading={heading}
      head={
        <>
          <DeviceGlyphView
            icon={icon}
            className="size-4 text-muted-foreground"
          />
          {toPeer ? (
            <DevicePickView
              toPeer={toPeer}
              name={deviceLabel}
              picked={target !== null}
            />
          ) : (
            <span className="font-medium">{deviceLabel}</span>
          )}
        </>
      }
      aside={target?.project?.name ?? cloneAside(target?.clone)}
      foot={setup}
    >
      {target === null ? (
        <p className="text-xs text-muted-foreground">No device picked yet.</p>
      ) : (
        lines
      )}
    </EndCard>
  );
}

const cloneAside = (clone: LandingTarget["clone"]) =>
  clone === undefined
    ? null
    : clone.found === "same-repo"
      ? clone.projectName
      : "new checkout";

export function SetupRowView({
  command,
  checked,
  onChange,
}: {
  command: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-3 border-t border-border px-5 py-3">
      <label
        htmlFor={id}
        className="min-w-0 flex-1 cursor-pointer leading-tight"
      >
        <span className="block text-xs font-medium">Run the setup script</span>
        <SimpleTooltip whenTruncated tip={command}>
          <span className="block truncate font-mono text-xs text-muted-foreground">
            {command}
          </span>
        </SimpleTooltip>
      </label>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        aria-label="Run the setup script"
      />
    </div>
  );
}

export function LandingLinesView({
  title,
  landingBranch,
  folder,
  refused,
  base,
}: {
  title: string | null;
  landingBranch: string;
  folder: string | undefined;
  refused: boolean;
  base: string | null;
}) {
  const path = `${base}${folder ?? "‹new name›"}`;
  return (
    <>
      <BranchLine
        title={title}
        branch={landingBranch}
        folder={folder ?? "new folder"}
        className={cn(refused && "text-amber-700 dark:text-amber-300")}
      />
      {base === null ? (
        <Skeleton className="h-3.5 w-2/3" />
      ) : (
        <SimpleTooltip whenTruncated tip={path}>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {path}
          </p>
        </SimpleTooltip>
      )}
    </>
  );
}

export function CloneLinesView({
  clone,
  title,
  worktree,
  offline,
  onChange,
  picker,
}: {
  clone: NonNullable<LandingTarget["clone"]>;
  title: string | null;
  worktree: Worktree;
  offline: boolean;
  onChange: () => void;
  picker: ReactNode;
}) {
  return (
    <>
      <BranchLine title={title} branch={worktree.branch} folder={undefined} />
      <div className="flex items-center gap-2">
        <PathSpan
          path={clone.dest}
          home={null}
          className={cn(
            "min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground",
            clone.found === "taken" && "text-amber-700 dark:text-amber-300",
          )}
        />
        <Button variant="outline" size="xs" onClick={onChange}>
          Change
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {offline ? (
          <>
            Cloned there first, unless it holds a checkout of{" "}
            {clone.projectName} by then.
          </>
        ) : clone.found === "same-repo" ? (
          <>
            A checkout of {clone.projectName} is already there, so the worktree
            lands in it.
          </>
        ) : clone.found === "taken" ? (
          <>Something other than a checkout of {clone.projectName} is there.</>
        ) : (
          <>
            No checkout of {clone.projectName} there yet, so it&apos;s cloned
            first.
          </>
        )}
      </p>
      {picker}
    </>
  );
}

function DevicePickView({
  toPeer,
  name,
  picked,
}: {
  toPeer: DestinationPick;
  name: string;
  picked: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1 font-medium whitespace-nowrap outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label="Destination device"
      >
        {picked ? name : "Pick a device"}
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={toPeer.pickedId ?? ""}
          onValueChange={(deviceId) => toPeer.onPick(String(deviceId))}
        >
          {toPeer.targets.map((candidate) => (
            <DropdownMenuRadioItem
              key={candidate.deviceId}
              className="pl-1.5 text-sm"
              value={candidate.deviceId}
              disabled={!candidate.ready && candidate.block !== "offline"}
            >
              <DeviceGlyphView
                icon={candidate.icon}
                className="size-4 text-muted-foreground"
              />
              <span className="min-w-0 flex-1 truncate">{candidate.label}</span>
              <span className="text-xs text-muted-foreground">
                {candidate.block === "offline"
                  ? "offline"
                  : candidate.block === "no-grant"
                    ? "read-only"
                    : candidate.project
                      ? ""
                      : "clones first"}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
