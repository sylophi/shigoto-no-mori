import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { type CallInput, hostKey } from "@/lib/queryKeys";

type PatchVariables = CallInput<"shigomori", "patch">;

// Only the changed keys, so what the terminal or another device changed
// meanwhile stays.
export function useShigomoriPatch() {
  const queryClient = useQueryClient();
  const { api, deviceId } = useHostScope();
  return useMutation({
    mutationFn: async ({ projectId, patch }: PatchVariables) => {
      await api.run(api.shigomori.patch({ projectId, patch }));
      return { projectId };
    },
    // Returning the config's read makes a save answer once it is in.
    onSuccess: ({ projectId }) => {
      void queryClient.invalidateQueries({
        queryKey: hostKey(deviceId, "launchers", "forProject", { projectId }),
      });
      return queryClient.invalidateQueries({
        queryKey: hostKey(deviceId, "shigomori", "read", { projectId }),
      });
    },
    meta: { errorTitle: "Couldn't save project config" },
  });
}
