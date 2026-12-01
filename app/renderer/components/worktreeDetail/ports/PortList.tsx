import { useState } from "react";
import {
  hasWorktreeData,
  MAX_CUSTOM_PORTS,
  type Worktree,
} from "@shigomori/contracts/schemas";
import { useCustomPortsWrite } from "@/hooks/ports/useCustomPorts";
import { useWorktreePorts } from "@/hooks/ports/useWorktreePorts";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useCanForwardPorts } from "@/hooks/remote/usePortForwards";
import { useRemoteDeviceLabel } from "@/hooks/remote/useDevices";
import { useWorktreeData } from "@/hooks/worktrees/useWorktreeData";
import { ForwardAllButton } from "./ForwardAllButton";
import {
  PortActionsView,
  PortListView,
} from "@shigomori/ui/views/worktreeDetail/ports/PortListView.tsx";
import { PortRow } from "./PortRow";

export type PortListState = ReturnType<typeof usePortList>;

export function usePortList(worktree: Worktree) {
  const { deviceId, remote } = useHostScope();
  // Granted while the verdict is in flight, so the list doesn't flash
  // read-only.
  const { canCommand: granted } = useCommandAccess();
  const deviceLabel = useRemoteDeviceLabel(deviceId);
  const canEdit = granted && hasWorktreeData(worktree);
  const portsQuery = useWorktreePorts(worktree);
  const customPorts = useCustomPortsWrite(worktree);
  const [adding, setAdding] = useState(false);
  // The cap is on the stored list: a custom entry on a number port-pool later
  // allocated is shadowed by the pool row but still occupies a slot.
  const storedQuery = useWorktreeData(
    canEdit ? worktree.projectId : null,
    canEdit ? worktree.id : null,
  );
  const atCap = (storedQuery.data?.ports?.length ?? 0) >= MAX_CUSTOM_PORTS;
  return {
    deviceId,
    remote,
    granted,
    deviceLabel,
    canEdit,
    isPending: portsQuery.isPending,
    isError: portsQuery.isError,
    ports: portsQuery.data?.ports ?? [],
    customPorts,
    forwardFrom: { projectId: worktree.projectId, worktreeId: worktree.id },
    adding,
    setAdding,
    atCap,
    canAdd:
      canEdit && !atCap && !portsQuery.isPending && !storedQuery.isPending,
  };
}

export function PortList({
  state,
  plain = false,
}: {
  state: PortListState;
  plain?: boolean;
}) {
  const {
    deviceId,
    remote,
    granted,
    deviceLabel,
    canEdit,
    isPending,
    isError,
    ports,
    customPorts,
    forwardFrom,
    adding,
    setAdding,
  } = state;
  return (
    <PortListView
      pending={isPending}
      failed={
        isError
          ? `Couldn't read this worktree's ports${remote ? ` from ${deviceLabel}` : ""}.`
          : undefined
      }
      rows={ports.map((entry) => (
        <PortRow
          key={entry.port}
          entry={entry}
          taken={ports}
          deviceId={deviceId}
          worktree={forwardFrom}
          remote={remote}
          granted={granted}
          onUpdate={
            entry.source === "custom" && canEdit
              ? (next) => customPorts.update(entry.port, next)
              : undefined
          }
          onRemove={
            entry.source === "custom" && canEdit
              ? () => customPorts.remove(entry.port)
              : undefined
          }
          plain={plain}
        />
      ))}
      adding={adding}
      taken={ports}
      onAdd={(entry) => customPorts.add(entry)}
      onAddDone={() => setAdding(false)}
      plain={plain}
    />
  );
}

export function PortActions({ state }: { state: PortListState }) {
  const canForwardPorts = useCanForwardPorts();
  const {
    deviceId,
    remote,
    granted,
    canEdit,
    ports,
    forwardFrom,
    adding,
    setAdding,
    atCap,
    canAdd,
  } = state;
  return (
    <PortActionsView
      forwardAll={
        remote &&
        canForwardPorts && (
          <ForwardAllButton
            deviceId={deviceId}
            worktree={forwardFrom}
            ports={ports}
            granted={granted}
          />
        )
      }
      canEdit={canEdit}
      adding={adding}
      atCap={atCap}
      canAdd={canAdd}
      onAdd={() => setAdding(true)}
    />
  );
}
