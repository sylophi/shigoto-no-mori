// Push-driven re-asks for what the host doesn't serve as views. No
// reachability gate: the session-landed sweep covers what changed while a
// device was down.
import { gitContract } from "@shigomori/contracts/modules/git";
import type { QueryClient } from "@tanstack/react-query";
import type { HostApi } from "@/hooks/remote/useHostScope";
import { invalidateWorktreePullRequests } from "@/hooks/worktrees/useWorktreePullRequest";
import { refreshQueries } from "@/lib/askAgain";
import { hostKey } from "@/lib/queryKeys";

export type WatchedHostApi = Pick<HostApi, "pushes" | "listen">;

export function watchHost(
  queryClient: QueryClient,
  deviceId: string,
  api: WatchedHostApi,
): () => void {
  const { listen, pushes } = api;
  const unsubscribes = [
    // The reads of a checkout's files: a pull or a switch replaced them.
    listen(pushes(gitContract, "projectChanged"), ({ projectId }) => {
      const project = { projectId };
      for (const queryKey of [
        hostKey(deviceId, "worktrees", "readFile", project),
        hostKey(deviceId, "sync", "worktreeFolder", project),
        hostKey(deviceId, "projects", "icon", project),
      ]) {
        refreshQueries(queryClient, { queryKey });
      }
    }),
    // The open worktree pages' PRs: the project's PR map carries no
    // mergeability. Scoped to the project, since the sweep broadcasts per
    // project and an unscoped invalidation would cost one `gh pr view` per
    // other project every sweep.
    listen(pushes(gitContract, "refsRefreshed"), ({ projectId }) => {
      invalidateWorktreePullRequests(queryClient, deviceId, projectId);
    }),
  ];
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
