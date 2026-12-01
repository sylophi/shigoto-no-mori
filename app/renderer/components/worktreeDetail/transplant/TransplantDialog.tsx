import { useState } from "react";
import { ArrowRight } from "lucide-react";
import type { UseMutationResult } from "@tanstack/react-query";
import {
  pullBringsIgnoredFiles,
  type SyncPullWorktreeResult,
  type SyncSourceFate,
  type SyncTeardownSourceResult,
} from "@shigomori/contracts/modules/sync";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import {
  type MoveMutation,
  useMoveWorktree,
  useTeardownSource,
} from "@/hooks/remote/useMoveWorktree";
import { DestinationProvider } from "@/hooks/remote/useHostScope";
import { modeOf } from "@shigomori/contracts/leaveOutRule";
import { selectionSummary } from "../flow/ignoreChoice";
import { PullFlowFrame, usePullFlow } from "../flow/PullFlow";
import {
  type FlowEnds,
  type TransferDialogProps,
  useFlowEnds,
} from "../flow/peerTargets";
import { TransplantHeadlineView } from "@shigomori/ui/views/worktreeDetail/transplant/TransplantDialogView.tsx";
import { TransplantFinish } from "./TransplantFinish";
import { TransplantReview } from "./TransplantReview";
import {
  type FlowStage,
  stepHeadline,
} from "@shigomori/ui/views/worktreeDetail/flow/pullSteps.ts";

const STEPS = [
  "Review & destination",
  "Transplant",
  "Finish up source",
] as const;

const TITLES: Record<FlowStage, string> = {
  review: "Transplant worktree",
  running: "Transplanting",
  failed: "Transplant stopped",
  cancelled: "Transplant cancelled",
  done: "Transplant complete",
};

export function TransplantDialog(props: TransferDialogProps) {
  const { picked, move, ends } = useFlowEnds(props);
  const pull = useMoveWorktree(move);
  const teardown = useTeardownSource(move);
  return (
    <DestinationProvider peer={picked}>
      <TransplantFlow
        worktree={props.worktree}
        project={props.project}
        sourceIdentity={props.sourceIdentity}
        {...ends}
        pull={pull}
        teardown={teardown}
        onClose={props.onClose}
      />
    </DestinationProvider>
  );
}

function TransplantFlow({
  worktree,
  project,
  sourceIdentity,
  localProject,
  sourceDeviceLabel,
  thisDeviceLabel,
  landing,
  toPeer,
  waitsFor,
  pull,
  teardown,
  onClose,
}: FlowEnds & {
  worktree: Worktree;
  project: Project;
  sourceIdentity: string;
  pull: MoveMutation<SyncPullWorktreeResult>;
  teardown: UseMutationResult<SyncTeardownSourceResult, Error, void>;
  onClose: () => void;
}) {
  // A queued transplant runs with nobody there, so the source stays unless
  // asked.
  const [fate, setFate] = useState<SyncSourceFate>("keep");
  const flow = usePullFlow({
    mutation: pull,
    worktree,
    project,
    sourceIdentity,
    localProject,
    toPeer,
    waitsFor,
    queueAs: { kind: "transplant", source: fate },
    onClose,
  });
  const { stage, progress, start, open, pull: choice, target } = flow;
  const mode = modeOf(choice.selection);
  const bringsFiles = pullBringsIgnoredFiles(mode);

  return (
    <PullFlowFrame
      flow={flow}
      worktree={worktree}
      reviewIcon={ArrowRight}
      titles={TITLES}
      sourceDeviceLabel={sourceDeviceLabel}
      thisDeviceLabel={thisDeviceLabel}
      landing={landing}
      steps={STEPS}
      stepsLabel="Transplant steps"
      progressExtras={{
        failedNote: landing.onPeer
          ? `The copy here is untouched. If the worktree already landed ${landing.on}, open it from the sidebar instead of retrying.`
          : undefined,
        cancelledNote: landing.onPeer
          ? `Nothing landed ${landing.on}, and the copy here is untouched.`
          : undefined,
        filesDetail: bringsFiles
          ? (selectionSummary(choice.selection) ?? "everything ignored, too")
          : undefined,
      }}
      onClose={onClose}
      headline={
        <TransplantHeadlineView
          stage={stage}
          branch={worktree.branch}
          sourceDeviceLabel={sourceDeviceLabel}
          thisDeviceLabel={thisDeviceLabel}
          away={landing.onPeer ? landing.to : `off ${sourceDeviceLabel}`}
          running={`${stepHeadline(progress.frame, sourceDeviceLabel, landing)}.`}
        />
      }
    >
      {stage === "review" && (
        <TransplantReview
          worktree={worktree}
          project={project}
          target={target}
          sourceDeviceLabel={sourceDeviceLabel}
          thisDeviceLabel={thisDeviceLabel}
          landing={landing}
          toPeer={toPeer}
          pull={choice}
          waitsFor={waitsFor}
          queueing={flow.queueing}
          fate={fate}
          onFate={setFate}
          onCancel={onClose}
          onStart={start}
        />
      )}
      {stage === "done" && pull.data && (
        <TransplantFinish
          result={pull.data}
          leftOutCount={
            mode === "custom"
              ? choice.selection.leftOut.size
              : mode === "everything"
                ? 0
                : null
          }
          worktree={worktree}
          project={project}
          sourceDeviceLabel={sourceDeviceLabel}
          thisDeviceLabel={thisDeviceLabel}
          landing={landing}
          teardown={teardown}
          onClose={onClose}
          onOpen={open}
        />
      )}
    </PullFlowFrame>
  );
}
