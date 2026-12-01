import {
  isRealBranch,
  type Project,
  type Worktree,
} from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useLocalProjectForIdentity } from "@/hooks/remote/useLocalProjectForIdentity";
import {
  useLocalMirrorBlocker,
  useMirrorHereBlocker,
  useWorktreeMirrorLinks,
} from "@/hooks/remote/useMirrors";
import { useRemoteDeviceLabel } from "@/hooks/remote/useDevices";
import { useQueuedMoveOf } from "@/hooks/remote/useMoveQueue";
import { useHasLocalHost } from "@/lib/localHost";
import {
  type TransferDialog,
  TransferActionsView,
} from "@shigomori/ui/views/worktreeDetail/TransferActionsView.tsx";
import { NoIdentityNoteView } from "@shigomori/ui/views/worktreeDetail/NoIdentityNoteView.tsx";
import {
  useMayTransfer,
  usePeerTargets,
  type PeerTarget,
} from "./flow/peerTargets";
import { MirrorDialog, MirrorToDialog } from "./mirror/MirrorDialog";
import {
  TransplantDialog,
  TransplantToDialog,
} from "./transplant/TransplantDialog";

interface TransferPartProps {
  worktree: Worktree;
  project: Project;
  part: "footer" | "option";
  open: TransferDialog;
  setOpen: (open: TransferDialog) => void;
}

export function hasOwnBranch(worktree: Worktree): boolean {
  return !worktree.detached && isRealBranch(worktree.branch);
}

export interface TransferOffers {
  mirror: boolean;
  mirrorBlocker: string | undefined;
  transplant: boolean;
  mirroring: boolean;
}

interface TransferSide {
  ready: boolean;
  mirrorBlocker: string | undefined;
}

export function useTransferOffers(
  worktree: Worktree,
  { ready, mirrorBlocker }: TransferSide,
): TransferOffers {
  const hasLocalHost = useHasLocalHost();
  const links = useWorktreeMirrorLinks(worktree);
  const queued = useQueuedMoveOf(worktree);
  const canOpen =
    hasLocalHost &&
    ready &&
    hasOwnBranch(worktree) &&
    links.length === 0 &&
    queued === undefined;
  return {
    mirror: canOpen,
    mirrorBlocker,
    transplant: canOpen && !worktree.isPrimary,
    mirroring: links.some(
      (link) => link.session !== undefined && link.runnerApi !== undefined,
    ),
  };
}

export function useToPeerSide(
  project: Project,
): TransferSide & { targets: PeerTarget[] } {
  const targets = usePeerTargets(project);
  return {
    targets,
    ready: targets.length > 0,
    mirrorBlocker: useLocalMirrorBlocker(),
  };
}

export function useHereSide(): TransferSide & { deviceLabel: string } {
  const { deviceId } = useHostScope();
  const deviceLabel = useRemoteDeviceLabel(deviceId);
  return {
    deviceLabel,
    ready: useMayTransfer(),
    mirrorBlocker: useMirrorHereBlocker(deviceLabel),
  };
}

export function TransferActions(props: TransferPartProps) {
  const { worktree, project, part, open } = props;
  const { remote } = useHostScope();
  const mayTransfer = useMayTransfer();
  const hasLocalHost = useHasLocalHost();
  // Keep mounted while a dialog is open so an in-progress run survives
  // transient grant or link drops.
  if (!(mayTransfer && hasOwnBranch(worktree)) && open === null) return null;
  if (project.identity == null) {
    return (
      remote && hasLocalHost && part === "footer" && <NoIdentityNoteView />
    );
  }
  const Side = remote ? TransfersHere : TransfersToPeer;
  return <Side {...props} sourceIdentity={project.identity} />;
}

function TransfersToPeer({
  worktree,
  project,
  part,
  open,
  setOpen,
  sourceIdentity,
}: TransferPartProps & { sourceIdentity: string }) {
  const side = useToPeerSide(project);
  const offers = useTransferOffers(worktree, side);
  const dialog = {
    worktree,
    project,
    sourceIdentity,
    targets: side.targets,
    onClose: () => setOpen(null),
  };
  return (
    <TransferActionsView
      part={part}
      here={false}
      mirror={offers.mirror ? { blocker: offers.mirrorBlocker } : null}
      transplant={offers.transplant}
      dialog={
        open === "mirror" ? (
          <MirrorToDialog {...dialog} />
        ) : open === "transplant" ? (
          <TransplantToDialog {...dialog} />
        ) : null
      }
      onOpen={setOpen}
    />
  );
}

function TransfersHere({
  worktree,
  project,
  part,
  open,
  setOpen,
  sourceIdentity,
}: TransferPartProps & { sourceIdentity: string }) {
  const side = useHereSide();
  const offers = useTransferOffers(worktree, side);
  const localProject = useLocalProjectForIdentity(sourceIdentity);
  const dialog = {
    worktree,
    project,
    sourceIdentity,
    localProject,
    sourceDeviceLabel: side.deviceLabel,
    onClose: () => setOpen(null),
  };
  return (
    <TransferActionsView
      part={part}
      here
      mirror={offers.mirror ? { blocker: offers.mirrorBlocker } : null}
      transplant={offers.transplant}
      dialog={
        open === "mirror" ? (
          <MirrorDialog {...dialog} />
        ) : open === "transplant" ? (
          <TransplantDialog {...dialog} />
        ) : null
      }
      onOpen={setOpen}
    />
  );
}
