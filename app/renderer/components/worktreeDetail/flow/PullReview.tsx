import { type ReactNode, useState } from "react";
import { Bookmark } from "lucide-react";
import { Button } from "@shigomori/ui/primitives/button.tsx";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import {
  branchInTheWay,
  pullBranchCollision,
  pullBranchInTheWay,
  pullFolderCollision,
} from "@shared/pullCollision";
import {
  pullLandingBranch,
  pullWorktreeName,
} from "@shigomori/contracts/git/branches";
import { useWorktreeBaseLabel } from "@/hooks/config/useWorktreeBaseLabel";
import { useBranches } from "@/hooks/git/useBranches";
import {
  DestinationScope,
  useDestinationScope,
  useHostScope,
} from "@/hooks/remote/useHostScope";
import { useDeviceIcon } from "@/hooks/remote/useDevices";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";
import { useWorktrees } from "@/hooks/worktrees/useWorktrees";
import { useWorktreePullRequest } from "@/hooks/worktrees/useWorktreePullRequest";
import { worktreeTitle } from "@shigomori/ui/lib/worktreeTitle.ts";
import { CloneFolderPicker } from "./cloneDestination";
import { useCreatePlan } from "./createPlan";
import type { PullChoiceState } from "./ignoreChoice";
import { browseWorktree, LeaveOutPicker } from "./LeaveOutPicker";
import {
  CloneLinesView,
  type DestinationPick,
  DestinationCardView,
  LandingLinesView,
  PullReviewFooterView,
  PullReviewStepView,
  SetupRowView,
  SourceCardView,
} from "@shigomori/ui/views/worktreeDetail/flow/PullReviewView.tsx";
import {
  cloneRefusal,
  type Landing,
  type LandingTarget,
} from "@shigomori/ui/views/worktreeDetail/flow/pullSteps.ts";

function useLocalCollision(
  localProject: Project | undefined,
  worktree: Worktree,
  landing: Landing,
): {
  landingBranch: string;
  refusal: string | null;
} {
  const { data: branches } = useBranches(localProject?.id ?? null);
  const { data: worktrees } = useWorktrees(localProject?.id ?? null);
  const landingBranch = pullLandingBranch(worktree);
  const held = branches?.local.includes(landingBranch) ?? false;
  const inTheWay = branchInTheWay(landingBranch, branches?.local ?? []);
  const holder = held
    ? worktrees?.find((entry) => entry.branch === landingBranch)
    : undefined;
  const name = pullWorktreeName(worktree);
  const taken =
    name !== undefined &&
    (worktrees?.some(
      (entry) => entry.name.toLowerCase() === name.toLowerCase(),
    ) ??
      false);
  const where = landing.onPeer ? landing.on : undefined;
  const refusal =
    localProject === undefined
      ? null
      : held
        ? pullBranchCollision(landingBranch, holder, where)
        : inTheWay !== undefined
          ? pullBranchInTheWay(landingBranch, inTheWay, where)
          : taken
            ? pullFolderCollision(name, `${localProject.name}/${name}`, where)
            : null;
  return { landingBranch, refusal };
}

export type PullReviewProps = {
  worktree: Worktree;
  project: Project;
  target: LandingTarget | null;
  sourceDeviceLabel: string;
  thisDeviceLabel: string;
  landing: Landing;
  toPeer?: DestinationPick;
  pull: PullChoiceState;
  waitsFor: string | null;
  queueing: boolean;
  onCancel: () => void;
  onStart: () => void;
};

export function PullReviewStep({
  worktree,
  project,
  target,
  sourceDeviceLabel,
  thisDeviceLabel,
  landing,
  toPeer,
  pull,
  waitsFor,
  queueing,
  onCancel,
  onStart,
  link,
  sourceHeading,
  destinationHeading,
  idleNote,
  startLabel,
  details,
}: PullReviewProps & {
  link: "move" | "mirror";
  sourceHeading: string;
  destinationHeading: string;
  idleNote: string;
  startLabel: string;
  details?: ReactNode;
}) {
  const { data: pr } = useWorktreePullRequest(project.id, worktree.branch);
  const title = worktreeTitle(worktree, pr);
  const noun = link === "move" ? "transplant" : "mirror";
  return (
    <PullReviewStepView
      link={link}
      source={
        <SourceCard
          heading={sourceHeading}
          title={title}
          pr={pr}
          worktree={worktree}
          project={project}
          sourceDeviceLabel={sourceDeviceLabel}
        />
      }
      destination={
        <DestinationScope>
          <DestinationCard
            heading={destinationHeading}
            title={title}
            worktree={worktree}
            target={target}
            deviceLabel={thisDeviceLabel}
            landing={landing}
            toPeer={toPeer}
            pull={pull}
            offline={waitsFor !== null}
          />
        </DestinationScope>
      }
      leaveOut={
        <LeaveOutPicker
          value={pull.selection}
          onChange={pull.setSelection}
          ignored={pull.ignored}
          renderBrowser={browseWorktree({
            projectId: project.id,
            id: worktree.id,
            path: worktree.path,
          })}
        >
          {pull.presetDiffers && (
            <Button variant="ghost" size="sm" onClick={pull.saveAsPreset}>
              <Bookmark />
              Save as project default
            </Button>
          )}
        </LeaveOutPicker>
      }
      details={details}
      footer={
        <DestinationScope>
          <PullReviewFooter
            worktree={worktree}
            target={target}
            landing={landing}
            waiting={pull.waiting || queueing}
            blocked={pull.blocked}
            idleNote={
              waitsFor === null
                ? idleNote
                : `${waitsFor} is offline, so the ${noun} waits and starts on its own once it's back. Keep the app running here until then.`
            }
            startLabel={waitsFor === null ? startLabel : `Queue ${noun}`}
            onCancel={onCancel}
            onStart={onStart}
          />
        </DestinationScope>
      }
    />
  );
}

function PullReviewFooter({
  worktree,
  target,
  landing,
  waiting,
  ...props
}: {
  worktree: Worktree;
  target: LandingTarget | null;
  landing: Landing;
  waiting: boolean;
  blocked: string | null;
  idleNote: string;
  startLabel: string;
  onCancel: () => void;
  onStart: () => void;
}) {
  const { refusal } = useLocalCollision(target?.project, worktree, landing);
  return (
    <PullReviewFooterView
      refusal={refusal ?? cloneRefusal(target?.clone)}
      unpicked={target === null}
      waiting={waiting || target?.clone?.ready === false}
      {...props}
    />
  );
}

function SourceCard({
  project,
  ...props
}: Omit<
  Parameters<typeof SourceCardView>[0],
  "projectName" | "icon" | "home"
> & { project: Project }) {
  const { deviceId } = useHostScope();
  const { data: runtime } = useRuntimeInfo();
  return (
    <SourceCardView
      {...props}
      projectName={project.name}
      icon={useDeviceIcon(deviceId)}
      home={runtime?.homedir ?? null}
    />
  );
}

function DestinationCard({
  heading,
  title,
  worktree,
  target,
  deviceLabel,
  landing,
  toPeer,
  pull,
  offline,
}: {
  heading: string;
  title: string | null;
  worktree: Worktree;
  target: LandingTarget | null;
  deviceLabel: string;
  landing: Landing;
  toPeer: DestinationPick | undefined;
  pull: PullChoiceState;
  offline: boolean;
}) {
  const { deviceId } = useDestinationScope();
  return (
    <DestinationCardView
      heading={heading}
      icon={useDeviceIcon(deviceId)}
      deviceLabel={deviceLabel}
      target={target}
      toPeer={toPeer}
      setup={
        target?.project && (
          <SetupRow
            localProject={target.project}
            checked={pull.runSetup}
            onChange={pull.setRunSetup}
          />
        )
      }
      lines={
        target === null ? null : target.project ? (
          <LandingLines
            title={title}
            worktree={worktree}
            project={target.project}
            landing={landing}
          />
        ) : (
          <CloneLines
            clone={target.clone}
            title={title}
            worktree={worktree}
            offline={offline && landing.onPeer}
          />
        )
      }
    />
  );
}

function SetupRow({
  localProject,
  ...props
}: {
  localProject: Project;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const command = useCreatePlan(localProject).setupCommand;
  if (command === "") return null;
  return <SetupRowView command={command} {...props} />;
}

function LandingLines({
  title,
  worktree,
  project,
  landing,
}: {
  title: string | null;
  worktree: Worktree;
  project: Project;
  landing: Landing;
}) {
  const { landingBranch, refusal } = useLocalCollision(
    project,
    worktree,
    landing,
  );
  return (
    <LandingLinesView
      title={title}
      landingBranch={landingBranch}
      folder={pullWorktreeName(worktree)}
      refused={refusal !== null}
      base={useWorktreeBaseLabel(project)}
    />
  );
}

function CloneLines({
  clone,
  title,
  worktree,
  offline,
}: {
  clone: NonNullable<LandingTarget["clone"]>;
  title: string | null;
  worktree: Worktree;
  offline: boolean;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <CloneLinesView
      clone={clone}
      title={title}
      worktree={worktree}
      offline={offline}
      onChange={() => setPicking(true)}
      picker={
        picking && (
          <CloneFolderPicker clone={clone} onClose={() => setPicking(false)} />
        )
      }
    />
  );
}
