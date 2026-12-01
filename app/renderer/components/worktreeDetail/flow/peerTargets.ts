// The peer's handlers re-verify the identity match, so this gate is only UX.
import { only } from "@shigomori/contracts/util/only";
import { useState } from "react";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import { useDeviceTabs } from "@/components/shared/DeviceTabs";
import { isHolder, useDeviceTargets } from "@/components/shared/deviceTargets";
import { useLocalDeviceName } from "@/hooks/account/useAccount";
import type {
  DestinationPick,
  PeerTarget as ViewPeerTarget,
} from "@shigomori/ui/views/worktreeDetail/flow/PullReviewView.tsx";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import type { Move } from "@/hooks/remote/useMoveWorktree";
import {
  type Landing,
  LANDS_HERE,
  landsOnPeer,
} from "@shigomori/ui/views/worktreeDetail/flow/pullSteps.ts";

export type PeerTarget = ViewPeerTarget & { api: HostApi | undefined };

export function usePeerTargets(project: Project): PeerTarget[] {
  // A device without a checkout reads "no-project" here. That's no block: its
  // tab's own block holds.
  const tabs = useDeviceTabs();
  return useDeviceTargets(project).flatMap((target): PeerTarget[] => {
    if (target.isThisDevice) return [];
    const block = isHolder(target)
      ? target.block
      : tabs.find((tab) => tab.deviceId === target.deviceId)?.block;
    return [
      {
        ...target,
        block,
        ready: block === undefined && target.api !== undefined,
      },
    ];
  });
}

export type TransferDestination =
  | {
      kind: "here";
      // Absent when the pull clones the repo first.
      localProject: Project | undefined;
      sourceDeviceLabel: string;
    }
  | { kind: "peer"; targets: PeerTarget[] };

export type TransferDialogProps = {
  worktree: Worktree;
  project: Project;
  sourceIdentity: string;
  destination: TransferDestination;
  onClose: () => void;
};

export type FlowEnds = {
  // Absent before a peer is picked, or when the pull clones the repo first.
  localProject: Project | undefined;
  sourceDeviceLabel: string;
  thisDeviceLabel: string;
  landing: Landing;
  toPeer?: DestinationPick;
  // Set while the other device is offline, which queues the transfer.
  waitsFor: string | null;
};

// A peer pick is held as it was picked, not re-read from the live list. A run
// takes minutes, and a peer that blips meanwhile must not pull the
// destination away.
export function useFlowEnds({
  worktree,
  project,
  sourceIdentity,
  destination,
}: TransferDialogProps): {
  picked: PeerTarget | null;
  move: Move;
  ends: FlowEnds;
} {
  const targets = destination.kind === "peer" ? destination.targets : [];
  const pickable = targets.filter(
    (target) => target.ready || target.block === "offline",
  );
  const ready = pickable.filter((target) => target.ready);
  const [picked, setPicked] = useState<PeerTarget | null>(
    only(ready.length > 0 ? ready : pickable) ?? null,
  );
  const localLabel = useLocalDeviceName();
  const sourceOffline = useScopedPeerOffline();
  if (destination.kind === "here") {
    const { localProject, sourceDeviceLabel } = destination;
    return {
      picked: null,
      move: {
        direction: "pull",
        source: { worktree, sourceProjectId: project.id, sourceIdentity },
      },
      ends: {
        localProject,
        sourceDeviceLabel,
        thisDeviceLabel: localLabel,
        landing: LANDS_HERE,
        waitsFor: sourceOffline ? sourceDeviceLabel : null,
      },
    };
  }
  const onPick = (deviceId: string) =>
    setPicked(pickable.find((target) => target.deviceId === deviceId) ?? null);
  const label = picked?.label ?? "another device";
  // Off the live list, so a device that comes back takes the flow at once.
  const live =
    targets.find((target) => target.deviceId === picked?.deviceId) ?? picked;
  return {
    picked,
    move: { direction: "send", worktree, targetDeviceId: picked?.deviceId },
    ends: {
      localProject: picked?.project,
      sourceDeviceLabel: localLabel,
      thisDeviceLabel: label,
      landing: landsOnPeer(label),
      toPeer: { targets, pickedId: picked?.deviceId ?? null, onPick },
      waitsFor: live?.block === "offline" ? label : null,
    },
  };
}

function useScopedPeerOffline(): boolean {
  const { deviceId } = useHostScope();
  return (
    useDeviceTabs().find((tab) => tab.deviceId === deviceId)?.block ===
    "offline"
  );
}

// An offline peer's grant can't be read until it's back, so one not refused
// yet offers the move, which then waits for the grant.
export function useMayTransfer(): boolean {
  const { granted, canCommand } = useCommandAccess();
  const offline = useScopedPeerOffline();
  return granted || (offline && canCommand);
}
