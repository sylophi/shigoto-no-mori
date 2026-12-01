import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { type CallInput, hostKey, hostRead } from "@/lib/queryKeys";

export function useWorktreeData(
  projectId: string | null,
  worktreeId: string | null,
) {
  return useQuery({
    ...hostRead(
      useHostScope(),
      "worktreeData",
      "read",
      projectId === null || worktreeId === null
        ? skipToken
        : { projectId, worktreeId },
    ),
    meta: { errorTitle: "Couldn't load worktree state" },
  });
}

type PortsPatchVariables = CallInput<"worktreeData", "patchPorts">;

// By number, so a port another device or the terminal added meanwhile stays.
export function useWorktreePortsPatch() {
  const queryClient = useQueryClient();
  const { api, deviceId } = useHostScope();
  return useMutation({
    mutationFn: async ({
      projectId,
      worktreeId,
      remove,
      put,
    }: PortsPatchVariables) => {
      await api.run(
        api.worktreeData.patchPorts({ projectId, worktreeId, remove, put }),
      );
      return { projectId, worktreeId };
    },
    onSuccess: ({ projectId, worktreeId }) => {
      void queryClient.invalidateQueries({
        queryKey: hostKey(deviceId, "worktreeData", "read", {
          projectId,
          worktreeId,
        }),
      });
    },
    meta: { errorTitle: "Couldn't save worktree state" },
  });
}
