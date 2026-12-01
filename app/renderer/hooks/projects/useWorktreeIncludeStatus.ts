import { useQuery, skipToken } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function useWorktreeIncludeStatus(projectId: string | null) {
  return useQuery({
    ...hostRead(
      useHostScope(),
      "projects",
      "worktreeIncludeStatus",
      projectId === null ? skipToken : { projectId },
    ),
    // Each fetch spawns two `git ls-files` walks on the host, so Cmd-Tabbing
    // while Configure is open shouldn't re-walk them.
    staleTime: 15_000,
    meta: { errorTitle: "Couldn't read .worktreeinclude" },
  });
}
