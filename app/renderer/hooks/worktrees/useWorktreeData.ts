import { useMutation } from "@tanstack/react-query";
import { worktreeDataContract } from "@shigomori/contracts/modules/worktreeData";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useHostView } from "@/hooks/remote/useHostView";
import type { CallInput } from "@/lib/queryKeys";

export function useWorktreeData(
  projectId: string | null,
  worktreeId: string | null,
) {
  return useHostView(
    worktreeDataContract,
    "watch",
    projectId === null || worktreeId === null
      ? null
      : { projectId, worktreeId },
    "Couldn't load worktree state",
  );
}

type PortsPatchVariables = CallInput<"worktreeData", "patchPorts">;

// By number, so a port another device or the terminal added meanwhile stays.
export function useWorktreePortsPatch() {
  const { api } = useHostScope();
  return useMutation({
    mutationFn: (input: PortsPatchVariables) =>
      api.run(api.worktreeData.patchPorts(input)),
    meta: { errorTitle: "Couldn't save worktree state" },
  });
}
