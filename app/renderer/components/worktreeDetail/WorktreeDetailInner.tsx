import { useState } from "react";
import { useScopedDeviceLabel } from "@/hooks/remote/useHostScope";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { DeviceChip } from "@/components/shared/DeviceChip";
import { WorktreeKindIcon } from "@/components/shared/WorktreeKindIcon";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useProjectNav } from "@/hooks/projects/useProjectNav";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";
import { useWorktreeDeletionFooter } from "@/hooks/worktrees/useWorktreeDeletionFooter";
import { useTakeWorktreeDialog } from "@/hooks/worktrees/useWorktreeNav";
import { useWorktreeTitle } from "@/hooks/worktrees/useWorktreeTitle";
import {
  CREATE_PHASE_LABEL,
  useWorktreeCreatePhase,
} from "@/hooks/worktrees/useWorktreeLifecycle";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import { BirthdayPartyView } from "@shigomori/ui/views/villagers/BirthdayPartyView.tsx";
import { ResidentFaceView } from "@shigomori/ui/views/villagers/ResidentFaceView.tsx";
import { useResident } from "@/hooks/villagers/useResident";
import { LaunchSection } from "./LaunchSection";
import { MirrorAction } from "./mirror/MirrorAction";
import { MirrorCopyTabs, useMirrorCopies } from "./mirror/MirrorCopyTabs";
import type { TransferDialog } from "@shigomori/ui/views/worktreeDetail/TransferActionsView.tsx";
import { TransferActions } from "./TransferActions";
import { QueuedMoveAction } from "./QueuedMoveAction";
import { FilesButton } from "./FilesButton";
import { PortsSection } from "./ports/PortsSection";
import { PullRequestLead } from "./pullRequests/PullRequestLead";
import { PullRequestSection } from "./pullRequests/PullRequestSection";
import { ScriptsSection } from "./scripts/ScriptsSection";
import { WorktreeDetailFooter } from "./WorktreeDetailFooter";
import { WorktreeDetailView } from "@shigomori/ui/views/worktreeDetail/WorktreeDetailView.tsx";
import { TerminalButton } from "./TerminalButton";
import { NewWindowOption } from "./NewWindowOption";
import { WorktreeHeader } from "./WorktreeHeader";
import { WorktreeLocation } from "./WorktreeLocation";
import { WorktreeActivityIndicator } from "./WorktreeActivityIndicator";
import { githubPageOf } from "@shigomori/contracts/predicates/remoteUrl";
import { GitSection } from "./git/GitSection";
import { DescriptionSection } from "./DescriptionSection";

interface InnerProps {
  worktree: Worktree;
  project: Project;
  siblings: readonly Worktree[];
}

// Split out so per-worktree hooks only subscribe once worktree and project
// resolve.
export function WorktreeDetailInner({
  worktree,
  project,
  siblings,
}: InnerProps) {
  const { toProjectPage } = useProjectNav();
  const [transferDialog, setTransferDialog] = useState<TransferDialog>(null);
  const [mirrorAsked, setMirrorAsked] = useState(false);
  useTakeWorktreeDialog((dialog) => {
    if (dialog === "mirroring") setMirrorAsked(true);
    else setTransferDialog(dialog);
  });
  const transfers = {
    worktree,
    project,
    open: transferDialog,
    setOpen: setTransferDialog,
  };
  // While the verdict is in flight, assume granted rather than flash a
  // read-only page that turns editable a moment later.
  const { canCommand: granted } = useCommandAccess();
  const deviceLabel = useScopedDeviceLabel();
  const { data: runtime } = useRuntimeInfo();
  const resident = useResident(worktree);
  const mirrorCopies = useMirrorCopies(worktree);
  const { title, description, pullRequestBody, pullRequest } =
    useWorktreeTitle(worktree);
  const {
    state: footerState,
    actions: footerActions,
    limboLabel,
  } = useWorktreeDeletionFooter(worktree, siblings);
  const home = runtime?.homedir ?? null;
  const inLimbo = limboLabel !== null;

  // Setup scripts can run alongside the user, so they only get a banner.
  // Carry-over moves real files, so it locks the page.
  const createPhase = useWorktreeCreatePhase(worktree);
  const bannerLabel =
    limboLabel ?? (createPhase ? CREATE_PHASE_LABEL[createPhase] : null);
  const locked = inLimbo || createPhase === "carryOver";
  const party =
    resident?.birthday && resident.face !== null && bannerLabel === null
      ? resident
      : null;

  return (
    <WorktreeDetailView
      party={party && <BirthdayPartyView villager={party} />}
      copyTabs={mirrorCopies && <MirrorCopyTabs copies={mirrorCopies} />}
      projectName={project.name}
      onConfigure={() => toProjectPage("configure", worktree.projectId)}
      location={<WorktreeLocation worktree={worktree} home={home} />}
      marks={
        <>
          <WorktreeActivityIndicator worktree={worktree} />
          <WorktreeKindIcon worktree={worktree} />
          {!mirrorCopies && <DeviceChip />}
        </>
      }
      face={<ResidentFaceView resident={resident} party={party !== null} />}
      header={
        <WorktreeHeader
          worktree={worktree}
          title={title}
          pr={pullRequest}
          githubPage={githubPageOf(project.remote)}
        />
      }
      banner={bannerLabel}
      locked={locked}
      description={
        description !== null && (
          <DescriptionSection
            worktree={worktree}
            description={description}
            pullRequestBody={pullRequestBody}
          />
        )
      }
      prLead={pullRequest && <PullRequestLead worktree={worktree} />}
      launch={<LaunchSection worktree={worktree} />}
      prSection={!pullRequest && <PullRequestSection worktree={worktree} />}
      git={<GitSection worktree={worktree} />}
      ports={<PortsSection worktree={worktree} />}
      scripts={<ScriptsSection worktree={worktree} />}
      footer={
        <WorktreeDetailFooter
          worktree={worktree}
          state={footerState}
          actions={footerActions}
          readOnlyNote={granted ? undefined : peerReadOnlyNote(deviceLabel)}
          leading={
            <>
              <FilesButton worktree={worktree} />
              <TerminalButton worktree={worktree} />
              <MirrorAction
                worktree={worktree}
                asked={mirrorAsked}
                onOpened={() => setMirrorAsked(false)}
              />
              <QueuedMoveAction worktree={worktree} />
              <TransferActions part="footer" {...transfers} />
            </>
          }
          options={
            <>
              <NewWindowOption worktree={worktree} />
              <TransferActions part="option" {...transfers} />
            </>
          }
        />
      }
    />
  );
}
