import {
  type SyncCloneDestination,
  type SyncCloneInto,
  type SyncPullProgress,
  type SyncPullStep,
  SyncPullStepSchema,
} from "@shigomori/contracts/modules/sync";
import {
  type CreatePhase,
  CreatePhaseSchema,
  type Project,
} from "@shigomori/contracts/schemas";

type TimelineStop = SyncPullStep | CreatePhase;
const createAt = SyncPullStepSchema.literals.indexOf("create") + 1;
const TIMELINE: TimelineStop[] = [
  ...SyncPullStepSchema.literals.slice(0, createAt),
  ...CreatePhaseSchema.literals,
  ...SyncPullStepSchema.literals.slice(createAt),
];
export function stepPosition(stop: TimelineStop): number {
  return TIMELINE.indexOf(stop);
}
export const AFTER_PULL_POSITION = TIMELINE.length;

export function framePosition(
  frame: SyncPullProgress | null,
  cloning: boolean,
): number {
  return stepPosition(
    frame?.createPhase ?? frame?.step ?? (cloning ? "clone" : "capture"),
  );
}

// A skipped row never runs, so when the host emits its frame, advance to the
// next non-skipped row.
export type StepState = "done" | "running" | "queued" | "skipped";
const taken = (row: { skipped?: boolean }) => !row.skipped;
export function stepStates<R extends { position: number; skipped?: boolean }>(
  rows: readonly R[],
  at: number,
): (R & { state: StepState })[] {
  const onSkipped = rows.some((row) => row.skipped && row.position === at);
  const next = rows.findIndex((row) => taken(row) && row.position > at);
  const running = onSkipped
    ? next === -1
      ? rows.length
      : next
    : rows.findLastIndex((row) => taken(row) && row.position <= at);
  return rows.map((row, index) => ({
    ...row,
    state: row.skipped
      ? "skipped"
      : index > running
        ? "queued"
        : index === running
          ? "running"
          : "done",
  }));
}

const CREATE_PHASE_SHARE: Record<CreatePhase, number> = {
  carryOver: 0.3,
  setup: 0.55,
  portPoolProvision: 0.8,
};

// Transfer gets the widest share since it has real byte progress.
export function overallProgress(frame: SyncPullProgress | null): number {
  if (frame === null) return 0.04;
  switch (frame.step) {
    case "clone":
      return 0.02 + byteRatio(frame) * 0.05;
    case "capture":
      return 0.08;
    case "transfer":
      return 0.12 + byteRatio(frame) * 0.48;
    case "create":
      return (
        0.62 +
        (frame.createPhase ? CREATE_PHASE_SHARE[frame.createPhase] : 0) * 0.28
      );
    case "apply":
      return 0.93;
    case "files":
      return 0.94 + byteRatio(frame) * 0.05;
  }
}

export function byteRatio(frame: {
  readonly bytes?: number | undefined;
  readonly totalBytes?: number | undefined;
}): number {
  const total = frame.totalBytes ?? 0;
  return total > 0 ? Math.min(1, (frame.bytes ?? 0) / total) : 0;
}

export type Landing = {
  onPeer: boolean;
  here: "here" | "there";
  on: string;
  to: string;
};
export const LANDS_HERE: Landing = {
  onPeer: false,
  here: "here",
  on: "here",
  to: "here",
};
export function landsOnPeer(label: string): Landing {
  return { onPeer: true, here: "there", on: `on ${label}`, to: `to ${label}` };
}

export function stepHeadline(
  frame: SyncPullProgress | null,
  sourceDeviceLabel: string,
  landing: Landing,
): string {
  const here = landing.on;
  switch (frame?.step ?? "capture") {
    case "clone":
      return `Cloning the repository from ${sourceDeviceLabel}`;
    case "capture":
      return `Capturing the uncommitted work on ${sourceDeviceLabel}`;
    case "transfer":
      return "Sending the branch and changes over the device link";
    case "create":
      switch (frame?.createPhase) {
        case "carryOver":
          return "Carrying files over into the new worktree";
        case "setup":
          return `Running the setup script ${here}`;
        case "portPoolProvision":
          return "Provisioning ports for the new worktree";
        default:
          return `Creating the worktree ${here}`;
      }
    case "apply":
      return `Re-applying your changes ${here}`;
    case "files":
      return landing.onPeer
        ? `Sending the ignored files over ${landing.to}`
        : `Bringing the ignored files over from ${sourceDeviceLabel}`;
  }
}

export type FlowStage = "review" | "running" | "failed" | "cancelled" | "done";

export type CloneDestination = {
  projectName: string;
  cloneInto: SyncCloneInto;
  dest: string;
  ready: boolean;
  found: SyncCloneDestination | undefined;
  setParent: (chosen: string) => void;
};

export const cloneRefusal = (clone: CloneDestination | undefined) =>
  clone?.found === "taken" ? `${clone.dest} already exists.` : null;

export type LandingTarget =
  | { project: Project; clone?: undefined }
  | { project?: undefined; clone: CloneDestination };
