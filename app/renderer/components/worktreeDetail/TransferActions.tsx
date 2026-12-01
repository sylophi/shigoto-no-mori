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
  type PeerTarget,
  type TransferDestination,
  useMayTransfer,
  usePeerTargets,
} from "./flow/peerTargets";
import { MirrorDialog } from "./mirror/MirrorDialog";
import { TransplantDialog } from "./transplant/TransplantDialog";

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

type SideProps = TransferPartProps & { sourceIdentity: string };

function TransfersToPeer(props: SideProps) {
  const side = useToPeerSide(props.project);
  return (
    <Transfers
      {...props}
      side={side}
      destination={{ kind: "peer", targets: side.targets }}
    />
  );
}

function TransfersHere(props: SideProps) {
  const side = useHereSide();
  return (
    <Transfers
      {...props}
      side={side}
      destination={{
        kind: "here",
        localProject: useLocalProjectForIdentity(props.sourceIdentity),
        sourceDeviceLabel: side.deviceLabel,
      }}
    />
  );
}

function Transfers({
  worktree,
  project,
  part,
  open,
  setOpen,
  sourceIdentity,
  side,
  destination,
}: SideProps & { side: TransferSide; destination: TransferDestination }) {
  const offers = useTransferOffers(worktree, side);
  const dialog = {
    worktree,
    project,
    sourceIdentity,
    destination,
    onClose: () => setOpen(null),
  };
  return (
    <TransferActionsView
      part={part}
      here={destination.kind === "here"}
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
