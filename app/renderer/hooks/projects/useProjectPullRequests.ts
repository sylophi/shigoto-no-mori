import { useQueryClient } from "@tanstack/react-query";
import { githubCliContract } from "@shigomori/contracts/modules/githubCli";
import type { Project } from "@shigomori/contracts/schemas";
import * as Atom from "effect/reactivity/Atom";
import type { QueryKeyRegistry } from "@/lib/queryKeys";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostViewAtom } from "@/lib/runtime/atoms";
import {
  useView,
  useViewErrorToast,
  useViews,
  viewsOf,
} from "@/lib/runtime/viewHooks";

export function invalidatePullRequestsForProject(
  qc: ReturnType<typeof useQueryClient>,
  keys: QueryKeyRegistry,
  projectId: string,
) {
  void qc.invalidateQueries({
    queryKey: keys.pullRequestsForProject(projectId),
  });
}

// The PR mutations write their outcome ahead of GitHub, so a page comparing
// itself with the map holds off while one runs.
export function pullRequestMutationKey(keys: QueryKeyRegistry) {
  return keys.pullRequestsAll();
}

const pullRequestsAtom = Atom.family((key: string) => {
  const [deviceId = "", projectId = ""] = key.split("\n");
  return hostViewAtom({
    deviceId,
    view: (api) =>
      api.view(githubCliContract, "watchProjectPullRequests", { projectId }),
  });
});

export const pullRequestsKey = (deviceId: string, projectId: string) =>
  `${deviceId}\n${projectId}`;

export const somePullRequestsAtom = viewsOf(pullRequestsAtom);

export function useProjectPullRequests(projectId: string) {
  const { deviceId, hasHost } = useHostScope();
  const state = useView(
    hasHost ? pullRequestsAtom(pullRequestsKey(deviceId, projectId)) : null,
  );
  useViewErrorToast(state, "Couldn't load pull requests");
  return state;
}

// Projects whose path is gone are skipped, since the read would fail on the
// missing repo.
export function useAllProjectPullRequests(projects: readonly Project[]) {
  const { deviceId, hasHost } = useHostScope();
  return useViews(
    somePullRequestsAtom,
    projects.map((project) =>
      hasHost && project.pathExists !== false
        ? pullRequestsKey(deviceId, project.id)
        : null,
    ),
  );
}
