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
import { useLocalDeviceName } from "@/hooks/account/useAccount";
import {
  type Move,
  type MoveMutation,
  useMoveWorktree,
  useTeardownSource,
} from "@/hooks/remote/useMoveWorktree";
import { DestinationProvider } from "@/hooks/remote/useHostScope";
import { modeOf } from "@shigomori/contracts/leaveOutRule";
import { selectionSummary } from "../flow/ignoreChoice";
import { PullFlowFrame, usePullFlow } from "../flow/PullFlow";
import type { DestinationPick } from "@shigomori/ui/views/worktreeDetail/flow/PullReviewView.tsx";
import {
  type PeerTarget,
  usePeerDestination,
  useSourceWaits,
} from "../flow/peerTargets";
import { TransplantHeadlineView } from "@shigomori/ui/views/worktreeDetail/transplant/TransplantDialogView.tsx";
import { TransplantFinish } from "./TransplantFinish";
import { TransplantReview } from "./TransplantReview";
import {
  type FlowStage,
  type Landing,
  LANDS_HERE,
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

export function TransplantDialog({
  worktree,
  project,
  sourceIdentity,
  localProject,
  sourceDeviceLabel,
  onClose,
}: {
  worktree: Worktree;
  project: Project;
  sourceIdentity: string;
  localProject: Project | undefined;
  sourceDeviceLabel: string;
  onClose: () => void;
}) {
  const move: Move = {
    direction: "pull",
    source: { worktree, sourceProjectId: project.id, sourceIdentity },
  };
  const pull = useMoveWorktree(move);
  const teardown = useTeardownSource(move);
  const thisDeviceLabel = useLocalDeviceName();
  return (
    <TransplantFlow
      worktree={worktree}
      project={project}
      sourceIdentity={sourceIdentity}
      localProject={localProject}
      sourceDeviceLabel={sourceDeviceLabel}
      thisDeviceLabel={thisDeviceLabel}
      waitsFor={useSourceWaits(sourceDeviceLabel)}
      pull={pull}
      teardown={teardown}
      onClose={onClose}
    />
  );
}

export function TransplantToDialog({
  worktree,
  project,
  sourceIdentity,
  targets,
  onClose,
}: {
  worktree: Worktree;
  project: Project;
  sourceIdentity: string;
  targets: PeerTarget[];
  onClose: () => void;
}) {
  const { picked, flow } = usePeerDestination(targets);
  const move: Move = {
    direction: "send",
    worktree,
    targetDeviceId: picked?.deviceId,
  };
  const send = useMoveWorktree(move);
  const teardown = useTeardownSource(move);
  return (
    <DestinationProvider peer={picked}>
      <TransplantFlow
        worktree={worktree}
        project={project}
        sourceIdentity={sourceIdentity}
        {...flow}
        pull={send}
        teardown={teardown}
        onClose={onClose}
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
  landing = LANDS_HERE,
  toPeer,
  waitsFor,
  pull,
  teardown,
  onClose,
}: {
  worktree: Worktree;
  project: Project;
  sourceIdentity: string;
  // Absent before a peer is picked, or when the pull clones the repo first.
  localProject: Project | undefined;
  sourceDeviceLabel: string;
  thisDeviceLabel: string;
  landing?: Landing;
  toPeer?: DestinationPick;
  // Set while the other device is offline, which queues the transplant.
  waitsFor: string | null;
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
