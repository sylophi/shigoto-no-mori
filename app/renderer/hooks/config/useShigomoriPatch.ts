import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ProjectSettingsPatch } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";

interface PatchVariables {
  projectId: string;
  patch: ProjectSettingsPatch;
}

// Only the changed keys, so what the terminal or another device changed
// meanwhile stays.
export function useShigomoriPatch() {
  const queryClient = useQueryClient();
  const { api, keys } = useHostScope();
  return useMutation({
    mutationFn: async ({ projectId, patch }: PatchVariables) => {
      await api.run(api.shigomori.patch({ projectId, patch }));
      return { projectId };
    },
    // Returning the config's read makes a save answer once it is in.
    onSuccess: ({ projectId }) => {
      void queryClient.invalidateQueries({
        queryKey: keys.projectLaunchers(projectId),
      });
      return queryClient.invalidateQueries({
        queryKey: keys.shigomoriConfig(projectId),
      });
    },
    meta: { errorTitle: "Couldn't save project config" },
  });
}
