import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";

export function usePortPoolActive(
  projectId: string,
  worktreeId: string | undefined,
) {
  const { api, keys } = useHostScope();
  return useQuery<boolean>({
    queryKey: keys.portPoolActive(projectId, worktreeId ?? ""),
    queryFn: ({ signal }) =>
      api.run(
        api.portPool.isActive({ projectId, worktreeId: worktreeId ?? "" }),
        { signal },
      ),
    enabled: worktreeId !== undefined,
    meta: { errorTitle: "Couldn't check port-pool config" },
  });
}
