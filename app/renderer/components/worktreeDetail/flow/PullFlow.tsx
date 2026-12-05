import { useEffect, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { CancelledError } from "@tanstack/react-query";
import type { SyncSourceFate } from "@shigomori/contracts/modules/sync";
import { presetOfSelection } from "@shigomori/contracts/leaveOutRule";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { useTransfer } from "@/hooks/remote/useMoveWorktree";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useQueueMove } from "@/hooks/remote/useMoveQueue";
import { toast } from "@/lib/toast";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { useLandingTarget } from "./cloneDestination";
import { usePullChoice } from "./ignoreChoice";
import {
  PullFlowFrameView,
  stageStep,
} from "@shigomori/ui/views/worktreeDetail/flow/PullFlowFrameView.tsx";
import { PullProgress } from "./PullProgress";
import type { PullProgressProps } from "@shigomori/ui/views/worktreeDetail/flow/PullProgressView.tsx";
import type { DestinationPick } from "@shigomori/ui/views/worktreeDetail/flow/PullReviewView.tsx";
import {
  type FlowStage,
  type Landing,
} from "@shigomori/ui/views/worktreeDetail/flow/pullSteps.ts";
import { useApi } from "@/lib/runtime/pageApi";

function stageOf(transfer: ReturnType<typeof useTransfer>): FlowStage {
  if (transfer.isPending) return "running";
  if (transfer.isSuccess) return "done";
  if (!transfer.isError) return "review";
  return transfer.error instanceof CancelledError ? "cancelled" : "failed";
}

export function usePullFlow({
  worktree,
  project,
  sourceIdentity,
  localProject,
  toPeer,
  waitsFor,
  kind,
  queuedFate,
  onClose,
}: {
  worktree: Worktree;
  project: Project;
  sourceIdentity: string;
  localProject: Project | undefined;
  toPeer: DestinationPick | undefined;
  waitsFor: string | null;
  kind: "transplant" | "mirror";
  // What a queued transplant does with its source. One run from here asks
  // once it has landed.
  queuedFate?: SyncSourceFate;
  onClose: () => void;
}) {
  const localDeviceId = useApi().deviceId;
  const scope = useHostScope();
  // Skip walking the source checkout when pulling from an offline peer.
  const pull = usePullChoice(
    project.id,
    worktree.id,
    sourceIdentity,
    waitsFor !== null && toPeer === undefined,
  );
  const queue = useQueueMove();
  const transfer = useTransfer(worktree);
  const target = useLandingTarget({
    localProject,
    sourceProject: project,
    unpicked: toPeer !== undefined && toPeer.pickedId === null,
    submitted: transfer.variables,
  });
  const destinationDeviceId = toPeer?.pickedId ?? localDeviceId;
  const nav = useWorktreeNav();
  const stage = stageOf(transfer);
  const [startedAt, setStartedAt] = useState(0);
  const [endedAt, setEndedAt] = useState(0);
  const now = useClock(stage === "running");

  const start = () => {
    const request = {
      direction: toPeer === undefined ? "pull" : "send",
      deviceId: toPeer?.pickedId ?? scope.deviceId,
      projectId: project.id,
      worktreeId: worktree.id,
      kind,
      branch: worktree.branch,
      identity: sourceIdentity,
      rule: presetOfSelection(pull.selection),
      runSetup: pull.runSetup,
      ...(target?.clone === undefined
        ? {}
        : { cloneInto: target.clone.cloneInto }),
    } as const;
    if (waitsFor !== null) {
      queue.mutate(
        {
          ...request,
          ...(queuedFate === undefined ? {} : { source: queuedFate }),
        },
        {
          onSuccess: () => {
            onClose();
            toast(`Queued for ${waitsFor}`, {
              description: `The ${kind} starts once ${waitsFor} is back online.`,
            });
          },
        },
      );
      return;
    }
    setStartedAt(performance.now());
    transfer.mutate(request, {
      onSettled: () => setEndedAt(performance.now()),
    });
  };

  const open = () => {
    if (!transfer.data) return;
    onClose();
    // Navigate explicitly to the destination device rather than the dialog's
    // source scope.
    const { projectId, id } = transfer.data.worktree;
    nav.toDeviceWorktree(destinationDeviceId, projectId, id);
  };

  return {
    stage,
    elapsed: (stage === "running" ? now : endedAt) - startedAt,
    progress: transfer,
    data: transfer.data,
    start,
    cancel: transfer.cancel,
    open,
    pull,
    target,
    error: transfer.error,
    queueing: queue.isPending,
  };
}

export type PullFlowState = ReturnType<typeof usePullFlow>;

type ProgressExtras = Pick<
  PullProgressProps,
  | "extraRows"
  | "filesDetail"
  | "sourcePart"
  | "runningNote"
  | "failedNote"
  | "cancelledNote"
  | "progressLabel"
>;

export function PullFlowFrame({
  flow,
  worktree,
  reviewIcon,
  titles,
  sourceDeviceLabel,
  thisDeviceLabel,
  landing,
  steps,
  stepsLabel,
  headline,
  progressExtras,
  onClose,
  children,
}: {
  flow: PullFlowState;
  worktree: Worktree;
  reviewIcon: LucideIcon;
  titles: Record<FlowStage, string>;
  sourceDeviceLabel: string;
  thisDeviceLabel: string;
  landing: Landing;
  steps: readonly string[];
  stepsLabel: string;
  headline: ReactNode;
  progressExtras: ProgressExtras;
  onClose: () => void;
  children: ReactNode;
}) {
  const { stage, elapsed, progress, target } = flow;
  const running = stage === "running";
  const title = `${titles[stage]}${running ? ` to ${thisDeviceLabel}` : ""}`;
  return (
    <ModalShell
      label={title}
      // Block dismissal while running so the user must use Cancel instead of
      // orphaning the move.
      onClose={running ? () => {} : onClose}
      closeOnEscape={!running}
      popoverClassName="max-w-4xl"
    >
      <PullFlowFrameView
        stage={stage}
        reviewIcon={reviewIcon}
        title={title}
        elapsed={elapsed}
        headline={headline}
        steps={steps}
        stepsLabel={stepsLabel}
        onClose={onClose}
      >
        {children}
        {stageStep(stage) === 1 && target && (
          <PullProgress
            frame={progress.frame}
            phasesSeen={progress.phasesSeen}
            sourceDeviceLabel={sourceDeviceLabel}
            thisDeviceLabel={thisDeviceLabel}
            worktree={worktree}
            target={target}
            runSetup={flow.pull.runSetup}
            landing={landing}
            error={stage === "failed" ? flow.error : undefined}
            cancelled={stage === "cancelled"}
            onCancel={flow.cancel}
            onClose={onClose}
            onRetry={flow.start}
            {...progressExtras}
          />
        )}
      </PullFlowFrameView>
    </ModalShell>
  );
}

function useClock(running: boolean): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!running) return;
    setNow(performance.now());
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}
