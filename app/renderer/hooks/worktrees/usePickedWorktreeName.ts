import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";

export function usePickedWorktreeName(projectId: string) {
  const { api, keys } = useHostScope();
  return useQuery<string>({
    queryKey: keys.pickedWorktreeName(projectId),
    queryFn: ({ signal }) =>
      api.run(api.projects.pickWorktreeName({ projectId }), { signal }),
    // Re-rolled per visit (gcTime drops it on unmount), but a focus refetch
    // would swap the suggested name out from under the user.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    gcTime: 0,
    meta: { errorTitle: "Couldn't pick worktree name" },
  });
}
