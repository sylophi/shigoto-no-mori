// The host re-probes every few seconds while anyone reads the view, so a dev
// server starting or stopping shows up on its own.
import { portsContract } from "@shigomori/contracts/modules/ports";
import type { WorktreePortsResult } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostView } from "@/hooks/remote/useHostView";
import { type LiveViewState, useView } from "@/lib/runtime/viewHooks";

export const worktreePortsView = (
  deviceId: string,
  worktree: { projectId: string; id: string },
) =>
  hostView(deviceId, portsContract, "watch", {
    projectId: worktree.projectId,
    worktreeId: worktree.id,
  });

export function useWorktreePorts(worktree: {
  projectId: string;
  id: string;
}): LiveViewState<WorktreePortsResult> {
  const { deviceId, hasHost } = useHostScope();
  return useView(hasHost ? worktreePortsView(deviceId, worktree) : null);
}
