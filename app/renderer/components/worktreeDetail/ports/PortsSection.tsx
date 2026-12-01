import type { Worktree } from "@shigomori/contracts/schemas";
import { PortActions, PortList, usePortList } from "./PortList";
import { PortsSectionView } from "@shigomori/ui/views/worktreeDetail/ports/PortsSectionView.tsx";

export function PortsSection({ worktree }: { worktree: Worktree }) {
  const state = usePortList(worktree);
  if (!state.canEdit && !state.isPending && state.ports.length === 0) {
    return null;
  }

  return (
    <PortsSectionView
      actions={<PortActions state={state} />}
      list={<PortList state={state} plain />}
    />
  );
}
