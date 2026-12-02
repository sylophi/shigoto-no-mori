import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PublishRepoPayload } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useAbortableMutation } from "@/lib/cancellable";
import { hostKey, hostRead } from "@/lib/queryKeys";
import { invalidatePullRequestsForProject } from "../projects/useProjectPullRequests";

// Quiet when it fails: the publish goes under gh's own user without it.
export function useGithubOwners(enabled: boolean) {
  return useQuery({
    ...hostRead(useHostScope(), "githubCli", "owners"),
    enabled,
    staleTime: Infinity,
    meta: { silentError: true },
  });
}

// `cancel` can leave the repo made and its push for the branch's Publish.
export function usePublishRepo() {
  const queryClient = useQueryClient();
  const { api, deviceId } = useHostScope();
  return useAbortableMutation<void, PublishRepoPayload>({
    mutationFn: (input, signal) =>
      api.run(api.githubCli.publish(input), { signal }),
    // A cancelled publish too, which can have made the repo.
    onSettled: (_data, _error, { projectId }) =>
      Promise.all([
        invalidatePullRequestsForProject(queryClient, deviceId, projectId),
        ...(["repoDescription", "repoMergeConfig"] as const).map((call) =>
          queryClient.invalidateQueries({
            queryKey: hostKey(deviceId, "githubCli", call, { projectId }),
          }),
        ),
      ]),
    // The caller says what failed: the project exists either way.
    meta: { silentError: true },
  });
}
