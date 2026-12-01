import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { pullRequestMutationKey } from "../projects/useProjectPullRequests";
import { optimisticPullRequestDetail } from "./optimisticPullRequestDetail";

interface DisableAutoMergeVariables {
  projectId: string;
  branch: string;
  number: number;
}

export function useDisablePullRequestAutoMerge() {
  const qc = useQueryClient();
  const { api, keys } = useHostScope();
  return useMutation({
    mutationKey: pullRequestMutationKey(keys),
    mutationFn: ({ projectId, number }: DisableAutoMergeVariables) =>
      api.run(api.githubCli.disablePullRequestAutoMerge({ projectId, number })),
    ...optimisticPullRequestDetail<DisableAutoMergeVariables>(
      qc,
      keys,
      (prev) => ({ ...prev, autoMerge: null }),
    ),
    // The sidebar's slim map doesn't carry the flag, so only this PR's page
    // re-reads.
    onSettled: (_data, _err, { projectId, branch }) => {
      void qc.invalidateQueries({
        queryKey: keys.worktreePullRequest(projectId, branch),
      });
    },
    meta: { silentError: true },
  });
}
