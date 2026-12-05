// Push-driven re-asks for what the host doesn't serve as views. No
// reachability gate: the session-landed sweep covers what changed while a
// device was down.
import { gitContract } from "@shigomori/contracts/modules/git";
import type { QueryClient } from "@tanstack/react-query";
import type { HostApi } from "@/hooks/remote/useHostScope";
import { invalidateWorktreePullRequests } from "@/hooks/worktrees/useWorktreePullRequest";
import { refreshQueries } from "@/lib/askAgain";
import { projectReadsOn } from "@/lib/queryKeys";

// Asked on their own clocks: an answer costs a `gh` call or a walk of the
// project's checkouts.
const dear = new Set<unknown>(["githubCli", "hygiene"]);

export type WatchedHostApi = Pick<HostApi, "pushes" | "listen">;

export function watchHost(
  queryClient: QueryClient,
  deviceId: string,
  api: WatchedHostApi,
): () => void {
  const { listen, pushes } = api;
  const unsubscribes = [
    // Every request that names the project: a pull, a commit or a switch can
    // change any of them.
    listen(pushes(gitContract, "projectChanged"), ({ projectId }) => {
      const ofProject = projectReadsOn(deviceId, projectId);
      refreshQueries(queryClient, {
        predicate: (query) => ofProject(query) && !dear.has(query.queryKey[2]),
      });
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
