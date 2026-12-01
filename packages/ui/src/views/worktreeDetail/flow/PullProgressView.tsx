import { AlertCircle, Ban, Check, type LucideIcon, Minus } from "lucide-react";
import type { ReactNode } from "react";
import {
  errorMessageOf,
  isCommandRefusedError,
} from "@shigomori/contracts/errors";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import type { SyncPullProgress } from "@shigomori/contracts/modules/sync";
import type { CreatePhase, Worktree } from "@shigomori/contracts/schemas";
import { Button } from "../../../primitives/button.tsx";
import { ErrorBanner } from "../../../primitives/error-banner.tsx";
import { DeviceGlyphView } from "../../shared/DeviceGlyphView.tsx";
import { peerReadOnlyNote } from "../../../lib/commandAccessCopy.ts";
import { formatBytes } from "../../../lib/formatBytes.ts";
import { pluralize } from "@shigomori/contracts/words";
import {
  pullLandingBranch,
  pullWorktreeName,
} from "@shigomori/contracts/git/branches";
import { cn } from "../../../lib/utils.ts";
import type { LandingTarget } from "./pullSteps.ts";
import { DialogBody, DialogFooter } from "../../../primitives/dialog.tsx";
import {
  AFTER_PULL_POSITION,
  framePosition,
  type Landing,
  LANDS_HERE,
  overallProgress,
  type StepState,
  stepPosition,
  stepStates,
} from "./pullSteps.ts";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";

export type CreatePlan = {
  carryOverCount: number;
  setupCommand: string;
  provisionsPorts: boolean;
};

type ExtraRow = { title: string; detail: ReactNode };
const NO_EXTRA_ROWS: ExtraRow[] = [];

type Row = ExtraRow & {
  position: number;
  skipped?: boolean;
};

const rowIf = (listed: boolean, row: Row): Row[] => (listed ? [row] : []);

export type PullProgressProps = {
  frame: SyncPullProgress | null;
  phasesSeen: ReadonlySet<CreatePhase>;
  worktree: Worktree;
  target: LandingTarget;
  sourceDeviceLabel: string;
  thisDeviceLabel: string;
  runSetup: boolean;
  error?: unknown;
  cancelled?: boolean;
  cancelling?: boolean;
  onCancel: () => void;
  onClose: () => void;
  onRetry: () => void;
  extraRows?: ExtraRow[];
  filesDetail?: string;
  sourcePart?: string;
  runningNote?: string;
  failedNote?: string;
  cancelledNote?: string;
  progressLabel?: string;
  landing?: Landing;
};

export function PullProgressView({
  sourceIcon,
  destinationIcon,
  plan,
  frame,
  phasesSeen,
  worktree,
  target,
  sourceDeviceLabel,
  thisDeviceLabel,
  runSetup,
  error,
  cancelled = false,
  cancelling = false,
  onCancel,
  onClose,
  onRetry,
  extraRows = NO_EXTRA_ROWS,
  filesDetail,
  sourcePart = "source, untouched",
  runningNote,
  failedNote,
  cancelledNote,
  progressLabel = "Transplant progress",
  landing = LANDS_HERE,
}: PullProgressProps & {
  sourceIcon: DeviceIcon;
  destinationIcon: DeviceIcon;
  plan: CreatePlan;
}) {
  const runningWords =
    runningNote ??
    `Nothing on ${sourceDeviceLabel} changes until you decide at the finish step.`;
  const failedWords =
    failedNote ??
    `The copy on ${sourceDeviceLabel} is untouched. If the worktree already landed here, open it from the sidebar instead of retrying.`;
  const cancelledWords =
    cancelledNote ??
    `Nothing landed ${landing.on}, and the copy on ${sourceDeviceLabel} is untouched.`;
  const projectName = target.project
    ? target.project.name
    : target.clone.projectName;
  const ended: Ended =
    error !== undefined ? "failed" : cancelled ? "cancelled" : null;
  const failed = ended === "failed";
  const count = worktree.changedCount;
  // Treat unreadable changedCount (null) as potentially dirty.
  const dirty = count !== 0;
  const folder = pullWorktreeName(worktree);
  const landingBranch = pullLandingBranch(worktree);
  const pullDone = frame?.step === "apply" && extraRows.length > 0;
  const ratio = pullDone ? 0.97 : overallProgress(frame);
  const caption = (step: "clone" | "transfer" | "files") =>
    frame?.step === step && frame.totalBytes
      ? `${formatBytes(frame.bytes ?? 0)} of ${formatBytes(frame.totalBytes)}`
      : null;
  const cloneCaption = caption("clone");
  const transferCaption = caption("transfer");
  const filesCaption = caption("files");

  const at = pullDone
    ? AFTER_PULL_POSITION
    : framePosition(frame, target.clone !== undefined);
  // Show planned phases and any reported ones. Mark planned phases skipped once
  // progress passes them unreported.
  const phaseRow = (
    phase: CreatePhase,
    planned: boolean,
    row: ExtraRow & { skipped?: boolean },
  ): Row[] =>
    rowIf(planned || phasesSeen.has(phase), {
      ...row,
      position: stepPosition(phase),
      skipped:
        row.skipped || (at > stepPosition(phase) && !phasesSeen.has(phase)),
    });

  const rows: Row[] = [
    ...rowIf(target.clone !== undefined, {
      title:
        target.clone?.found === "same-repo"
          ? `Add ${projectName} on ${thisDeviceLabel}`
          : `Clone ${projectName} to ${thisDeviceLabel}`,
      detail: cloneCaption ?? (
        <span className="font-mono">{target.clone?.dest}</span>
      ),
      position: stepPosition("clone"),
    }),
    {
      title: `Capture on ${sourceDeviceLabel}`,
      detail:
        count === null
          ? "its changes couldn't be read"
          : count > 0
            ? pluralize(count, "uncommitted file")
            : "clean tree, nothing to capture",
      position: stepPosition("capture"),
    },
    {
      title: "Transfer over the device link",
      detail:
        transferCaption ??
        (dirty ? "the branch and your changes" : "the branch"),
      position: stepPosition("transfer"),
    },
    {
      title: `Create the worktree on ${thisDeviceLabel}`,
      detail: (
        <>
          <span className="font-mono">{landingBranch}</span>
          {folder !== undefined && (
            <>
              {" in "}
              <span className="font-mono">{folder}</span>
            </>
          )}
        </>
      ),
      position: stepPosition("create"),
    },
    ...phaseRow("carryOver", plan.carryOverCount > 0, {
      title: "Carry files over",
      detail:
        plan.carryOverCount > 0
          ? `${pluralize(plan.carryOverCount, "path")} from ${projectName}`
          : `from ${projectName}`,
    }),
    ...phaseRow("setup", plan.setupCommand !== "", {
      title: "Run the setup script",
      detail: <span className="font-mono">{plan.setupCommand}</span>,
      skipped: !runSetup,
    }),
    ...phaseRow("portPoolProvision", plan.provisionsPorts, {
      title: "Provision ports",
      detail: "port-pool",
    }),
    {
      title: "Re-apply your changes",
      detail: dirty ? "unstaged and staged, as they were" : "clean tree",
      position: stepPosition("apply"),
      skipped: !dirty,
    },
    ...rowIf(filesDetail !== undefined, {
      title: landing.onPeer
        ? "Send the ignored files over"
        : "Bring the ignored files over",
      detail: filesCaption ?? filesDetail,
      position: stepPosition("files"),
    }),
    ...extraRows.map((row, index) => ({
      ...row,
      position: AFTER_PULL_POSITION + index,
    })),
  ];
  const steps = stepStates(rows, at);

  return (
    <>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <DeviceEnd
              icon={sourceIcon}
              name={sourceDeviceLabel}
              part={sourcePart}
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="h-4 truncate text-center text-xs text-sky-700 dark:text-sky-300">
                {ended !== null
                  ? ENDED_LOOK[ended].word
                  : cancelling
                    ? "cancelling"
                    : (cloneCaption ?? transferCaption ?? filesCaption ?? " ")}
              </p>
              <div
                role="progressbar"
                aria-label={progressLabel}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(ratio * 100)}
                className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-500 ease-out",
                    ended === null ? "bg-sky-500" : ENDED_LOOK[ended].solid,
                  )}
                  style={{ width: `${Math.round(ratio * 100)}%` }}
                />
              </div>
            </div>
            <DeviceEnd
              icon={destinationIcon}
              name={thisDeviceLabel}
              part="destination"
              align="end"
            />
          </div>

          <ol className="space-y-1">
            {steps.map((row) => (
              <StepRow
                key={row.title}
                state={row.state}
                ended={ended}
                title={row.title}
                detail={row.detail}
              />
            ))}
          </ol>

          {failed &&
            (isCommandRefusedError(error) ? (
              <ErrorBanner>
                {peerReadOnlyNote(
                  landing.onPeer ? thisDeviceLabel : sourceDeviceLabel,
                )}
              </ErrorBanner>
            ) : (
              <ErrorBanner
                message={errorMessageOf(error)}
                title="The transfer failed"
              />
            ))}
        </div>
      </DialogBody>

      {ended !== null ? (
        <DialogFooter note={cancelled ? cancelledWords : failedWords}>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
        </DialogFooter>
      ) : (
        <DialogFooter
          note={
            cancelling
              ? `Cancelling. Whatever landed ${landing.on} is being removed.`
              : runningWords
          }
        >
          <Button
            variant="ghost"
            size="sm"
            onClick={onCancel}
            disabled={cancelling}
          >
            {cancelling ? "Cancelling…" : "Cancel"}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}

function DeviceEnd({
  icon,
  name,
  part,
  align = "start",
}: {
  icon: DeviceIcon;
  name: string;
  part: string;
  align?: "start" | "end";
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-2",
        align === "end" && "flex-row-reverse text-right",
      )}
    >
      <DeviceGlyphView icon={icon} className="size-4 text-muted-foreground" />
      <div className="leading-tight">
        <p className="text-sm font-medium">{name}</p>
        <p className="text-2xs text-muted-foreground">{part}</p>
      </div>
    </div>
  );
}

type Ended = "failed" | "cancelled" | null;
const ENDED_LOOK: Record<
  Exclude<Ended, null>,
  { word: string; solid: string; soft: string; icon: LucideIcon }
> = {
  failed: {
    word: "stopped",
    solid: "bg-rose-500",
    soft: "bg-rose-500/10",
    icon: AlertCircle,
  },
  cancelled: {
    word: "cancelled",
    solid: "bg-amber-500",
    soft: "bg-amber-500/10",
    icon: Ban,
  },
};

function StepRow({
  state,
  ended,
  title,
  detail,
}: {
  state: StepState;
  ended: Ended;
  title: string;
  detail: ReactNode;
}) {
  const endedHere = state === "running" ? ended : null;
  return (
    <li
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2 text-sm",
        state === "running" && ended === null && "bg-sky-500/10",
        endedHere !== null && ENDED_LOOK[endedHere].soft,
        (state === "queued" || state === "skipped") && "text-muted-foreground",
      )}
    >
      <StepMark state={state} ended={endedHere} />
      <SimpleTooltip
        whenTruncated
        tip={
          <>
            {title} {detail}
          </>
        }
      >
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium">{title}</span>
          <span className="ml-2 text-xs text-muted-foreground">{detail}</span>
        </span>
      </SimpleTooltip>
      <span className="shrink-0 text-xs text-muted-foreground">
        {endedHere === null ? state : ENDED_LOOK[endedHere].word}
      </span>
    </li>
  );
}

function StepMark({ state, ended }: { state: StepState; ended: Ended }) {
  if (ended !== null || state === "done") {
    const look = ended === null ? null : ENDED_LOOK[ended];
    const Icon = look?.icon ?? Check;
    return (
      <span
        aria-hidden
        className={cn(
          "flex size-4 shrink-0 items-center justify-center rounded-full text-background",
          look?.solid ?? "bg-emerald-500",
        )}
      >
        <Icon className="size-2.5" />
      </span>
    );
  }
  if (state === "skipped") {
    return (
      <span
        aria-hidden
        className="flex size-4 shrink-0 items-center justify-center rounded-full bg-muted-foreground/20 text-muted-foreground"
      >
        <Minus className="size-2.5" />
      </span>
    );
  }
  if (state === "running") {
    return (
      <span aria-hidden className="relative flex size-4 shrink-0">
        <span className="absolute inset-0 animate-ping rounded-full bg-sky-500/40" />
        <span className="relative m-auto size-2.5 rounded-full bg-sky-500" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="size-4 shrink-0 rounded-full bg-muted-foreground/20"
    />
  );
}
