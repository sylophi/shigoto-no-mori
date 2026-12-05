import { portPoolContract } from "@shigomori/contracts/modules/portPool";
import { useHostView } from "@/hooks/remote/useHostView";

export function usePortPoolActive(
  projectId: string,
  worktreeId: string | undefined,
) {
  return useHostView(
    portPoolContract,
    "watchActive",
    worktreeId === undefined ? null : { projectId, worktreeId },
    "Couldn't check port-pool config",
  );
}
