import { useQuery, skipToken } from "@tanstack/react-query";
import type { WorktreeIncludeStatus } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";

export function useWorktreeIncludeStatus(projectId: string | null) {
  const { api, keys } = useHostScope();
  return useQuery<WorktreeIncludeStatus | null>({
    queryKey: keys.worktreeIncludeStatus(projectId),
    queryFn:
      projectId !== null
        ? ({ signal }) =>
            api.run(api.projects.worktreeIncludeStatus({ projectId }), {
              signal,
            })
        : skipToken,
    // Each fetch spawns two `git ls-files` walks on the host, so Cmd-Tabbing
    // while Configure is open shouldn't re-walk them.
    staleTime: 15_000,
    meta: { errorTitle: "Couldn't read .worktreeinclude" },
  });
}
