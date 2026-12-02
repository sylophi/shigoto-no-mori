import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import {
  pullRequestWriteKey,
  worktreePullRequestKey,
} from "@/hooks/worktrees/useWorktreePullRequest";
import { optimisticPullRequestDetail } from "./optimisticPullRequestDetail";

interface DisableAutoMergeVariables {
  projectId: string;
  branch: string;
  number: number;
}

export function useDisablePullRequestAutoMerge() {
  const qc = useQueryClient();
  const { api, deviceId } = useHostScope();
  return useMutation({
    mutationKey: pullRequestWriteKey(deviceId),
    mutationFn: ({ projectId, number }: DisableAutoMergeVariables) =>
      api.run(api.githubCli.disablePullRequestAutoMerge({ projectId, number })),
    ...optimisticPullRequestDetail<DisableAutoMergeVariables>(
      qc,
      deviceId,
      (prev) => ({ ...prev, autoMerge: null }),
    ),
    // The sidebar's slim map doesn't carry the flag, so only this PR's page
    // re-reads.
    onSettled: (_data, _err, { projectId, branch }) => {
      void qc.invalidateQueries({
        queryKey: worktreePullRequestKey(deviceId, projectId, branch),
      });
    },
    meta: { silentError: true },
  });
}
