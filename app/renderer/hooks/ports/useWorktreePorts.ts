// The host re-probes every few seconds while anyone reads the view, so a dev
// server starting or stopping shows up on its own.
import { portsContract } from "@shigomori/contracts/modules/ports";
import type { WorktreePortsResult } from "@shigomori/contracts/schemas";
import * as Atom from "effect/reactivity/Atom";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { worktreeViewGeneration } from "@/hooks/worktrees/useWorktrees";
import { hostViewAtom } from "@/lib/runtime/atoms";
import { type LiveViewState, useView } from "@/lib/runtime/viewHooks";

const worktreePortsAtom = Atom.family((key: string) => {
  const [deviceId = "", projectId = "", worktreeId = ""] = key.split("\n");
  return hostViewAtom({
    deviceId,
    view: (api) => api.view(portsContract, "watch", { projectId, worktreeId }),
  });
});

export const worktreePortsView = (
  deviceId: string,
  worktree: { projectId: string; id: string },
) =>
  worktreePortsAtom(
    `${deviceId}\n${worktree.projectId}\n${worktree.id}\n${worktreeViewGeneration(deviceId, worktree.id)}`,
  );

export function useWorktreePorts(worktree: {
  projectId: string;
  id: string;
}): LiveViewState<WorktreePortsResult> {
  const { deviceId, hasHost } = useHostScope();
  return useView(hasHost ? worktreePortsView(deviceId, worktree) : null);
}
