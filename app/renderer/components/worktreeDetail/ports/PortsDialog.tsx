import type { Worktree } from "@shigomori/contracts/schemas";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { useCanForwardPorts } from "@/hooks/remote/usePortForwards";
import { PortActions, PortList, usePortList } from "./PortList";
import { PortsDialogView } from "@shigomori/ui/views/worktreeDetail/ports/PortsDialogView.tsx";

export function PortsDialog({
  worktree,
  onClose,
}: {
  worktree: Worktree;
  onClose: () => void;
}) {
  const canForwardPorts = useCanForwardPorts();
  const state = usePortList(worktree);
  const { remote, deviceLabel } = state;

  return (
    <ModalShell
      label={remote ? `Ports on ${deviceLabel}` : "Ports"}
      onClose={onClose}
      popoverClassName="max-w-2xl"
    >
      <PortsDialogView
        remote={remote}
        deviceLabel={deviceLabel}
        canForward={canForwardPorts}
        list={<PortList state={state} />}
        actions={<PortActions state={state} />}
        onClose={onClose}
      />
    </ModalShell>
  );
}
