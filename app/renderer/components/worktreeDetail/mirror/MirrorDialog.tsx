import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { pullLandingBranch } from "@shigomori/contracts/git/branches";
import type { MirrorSession } from "@shigomori/contracts/modules/mirror";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import { useLocalDeviceName } from "@/hooks/account/useAccount";
import { DestinationProvider, DeviceScope } from "@/hooks/remote/useHostScope";
import {
  useCopyOff,
  useMirrors,
  useStartMirror,
} from "@/hooks/remote/useMirrors";
import { useApi } from "@/lib/runtime/pageApi";
import { PullFlowFrame, usePullFlow } from "../flow/PullFlow";
import { LandedPath } from "../flow/FlowChrome";
import { PullReviewStep } from "../flow/PullReview";
import {
  type PeerTarget,
  usePeerDestination,
  useSourceWaits,
} from "../flow/peerTargets";
import type { DestinationPick } from "@shigomori/ui/views/worktreeDetail/flow/PullReviewView.tsx";
import {
  type FlowStage,
  type Landing,
  LANDS_HERE,
  stepHeadline,
} from "@shigomori/ui/views/worktreeDetail/flow/pullSteps.ts";
import { selectionSummary, sessionSummary } from "../flow/ignoreChoice";
import { describeMirror } from "@shigomori/ui/views/worktreeDetail/mirror/mirrorStatus.ts";
import {
  MirrorHeadlineView,
  MirrorLiveView,
} from "@shigomori/ui/views/worktreeDetail/mirror/MirrorDialogView.tsx";

const STEPS = ["Review", "Mirror", "Live"] as const;

const TITLES: Record<FlowStage, string> = {
  review: "Mirror worktree",
  running: "Mirroring",
  failed: "Mirror didn't start",
  cancelled: "Mirror cancelled",
  done: "Mirror live",
};

export function MirrorDialog({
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
  const thisDeviceLabel = useLocalDeviceName();
  const mirror = useStartMirror({
    direction: "pull",
    source: { worktree, sourceProjectId: project.id, sourceIdentity },
  });
  return (
    <MirrorFlow
      worktree={worktree}
      project={project}
      sourceIdentity={sourceIdentity}
      localProject={localProject}
      sourceDeviceLabel={sourceDeviceLabel}
      thisDeviceLabel={thisDeviceLabel}
      waitsFor={useSourceWaits(sourceDeviceLabel)}
      mirror={mirror}
      onClose={onClose}
    />
  );
}

export function MirrorToDialog({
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
  const mirror = useStartMirror({
    direction: "send",
    worktree,
    targetDeviceId: picked?.deviceId,
  });
  return (
    <DestinationProvider peer={picked}>
      <MirrorFlow
        worktree={worktree}
        project={project}
        sourceIdentity={sourceIdentity}
        {...flow}
        mirror={mirror}
        onClose={onClose}
      />
    </DestinationProvider>
  );
}

function MirrorFlow({
  worktree,
  project,
  sourceIdentity,
  localProject,
  sourceDeviceLabel,
  thisDeviceLabel,
  landing = LANDS_HERE,
  toPeer,
  waitsFor,
  mirror,
  onClose,
}: {
  worktree: Worktree;
  project: Project;
  sourceIdentity: string;
  localProject: Project | undefined;
  sourceDeviceLabel: string;
  thisDeviceLabel: string;
  landing?: Landing;
  toPeer?: DestinationPick;
  waitsFor: string | null;
  mirror: ReturnType<typeof useStartMirror>;
  onClose: () => void;
}) {
  const flow = usePullFlow({
    mutation: mirror,
    worktree,
    project,
    sourceIdentity,
    localProject,
    toPeer,
    waitsFor,
    queueAs: { kind: "mirror" },
    onClose,
  });
  const { stage, progress, start, open, pull, target } = flow;
  const summary = selectionSummary(pull.selection);
  const landingBranch = pullLandingBranch(worktree);
  const finish = stage === "done" ? open : onClose;

  return (
    <PullFlowFrame
      flow={flow}
      worktree={worktree}
      reviewIcon={RefreshCw}
      titles={TITLES}
      sourceDeviceLabel={sourceDeviceLabel}
      thisDeviceLabel={thisDeviceLabel}
      landing={landing}
      steps={STEPS}
      stepsLabel="Mirror steps"
      progressExtras={{
        extraRows: [
          {
            title: "Match the files and open the mirror",
            detail: summary ?? "both ways",
          },
        ],
        sourcePart: "source",
        progressLabel: "Mirror progress",
        runningNote: "",
        failedNote: "Nothing was left behind, so trying again starts clean.",
        cancelledNote: "",
      }}
      onClose={finish}
      headline={
        <MirrorHeadlineView
          stage={stage}
          branch={worktree.branch}
          landingBranch={landingBranch}
          sourceDeviceLabel={sourceDeviceLabel}
          on={landing.on}
          running={
            progress.frame === null
              ? landing.onPeer
                ? `Reaching ${thisDeviceLabel}.`
                : "Reaching the source."
              : progress.frame.step === "apply" && !mirror.isSuccess
                ? "Opening the mirror."
                : `${stepHeadline(progress.frame, sourceDeviceLabel, landing)}.`
          }
        />
      }
    >
      {stage === "review" && (
        <PullReviewStep
          link="mirror"
          sourceHeading="Original"
          destinationHeading="Copy"
          idleNote=""
          startLabel="Start mirroring"
          worktree={worktree}
          project={project}
          target={target}
          sourceDeviceLabel={sourceDeviceLabel}
          thisDeviceLabel={thisDeviceLabel}
          landing={landing}
          toPeer={toPeer}
          pull={pull}
          waitsFor={waitsFor}
          queueing={flow.queueing}
          onCancel={onClose}
          onStart={start}
        />
      )}
      {stage === "done" && mirror.data && (
        <RunnerScope runsHere={toPeer !== undefined}>
          <MirrorLive
            session={mirror.data.session}
            landed={mirror.data.worktree}
            branch={landingBranch}
            sourceDeviceLabel={sourceDeviceLabel}
            thisDeviceLabel={thisDeviceLabel}
            dirtyApplied={!mirror.data.captured || mirror.data.dirtyApplied}
            crlfScripts={mirror.data.crlfScripts}
            onDone={finish}
          />
        </RunnerScope>
      )}
    </PullFlowFrame>
  );
}

function RunnerScope({
  runsHere,
  children,
}: {
  runsHere: boolean;
  children: ReactNode;
}) {
  const localDeviceId = useApi().deviceId;
  return runsHere ? (
    <DeviceScope deviceId={localDeviceId}>{children}</DeviceScope>
  ) : (
    children
  );
}

function MirrorLive({
  session,
  landed,
  ...props
}: {
  session: string;
  landed: Worktree;
  branch: string;
  sourceDeviceLabel: string;
  thisDeviceLabel: string;
  dirtyApplied: boolean;
  crlfScripts: boolean;
  onDone: () => void;
}) {
  const { sessions, daemon, daemonFailure } = useMirrors();
  const live: MirrorSession | undefined = sessions.find(
    (entry) => entry.session === session,
  );
  const copyOff = useCopyOff(live?.deviceId);
  return (
    <MirrorLiveView
      {...props}
      path={<LandedPath path={landed.path} />}
      status={
        live === undefined
          ? null
          : describeMirror(live, {
              engine: daemon,
              engineFailure: daemonFailure,
              copyOff,
            })
      }
      summary={live === undefined ? null : sessionSummary(live)}
    />
  );
}
