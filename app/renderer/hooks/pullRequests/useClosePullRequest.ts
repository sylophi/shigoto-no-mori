import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PullRequestDetail } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import {
  pullRequestWriteKey,
  worktreePullRequestKey,
} from "@/hooks/worktrees/useWorktreePullRequest";
import { invalidatePullRequestsForProject } from "../projects/useProjectPullRequests";

interface CloseVariables {
  projectId: string;
  branch: string;
  number: number;
  comment: string;
}

export function useClosePullRequest() {
  const qc = useQueryClient();
  const { api, deviceId } = useHostScope();
  return useMutation<void, Error, CloseVariables>({
    mutationKey: pullRequestWriteKey(deviceId),
    mutationFn: ({ projectId, number, comment }) =>
      api.run(api.githubCli.closePullRequest({ projectId, number, comment })),
    // Written after, not ahead: a closed PR swaps the merge box for the
    // cleanup one, which would take a failure's banner with it.
    onSuccess: (_data, { projectId, branch }) => {
      const key = worktreePullRequestKey(deviceId, projectId, branch);
      const prev = qc.getQueryData<PullRequestDetail | null>(key);
      if (prev) qc.setQueryData(key, { ...prev, state: "CLOSED" as const });
    },
    onSettled: (_data, _err, { projectId }) => {
      void invalidatePullRequestsForProject(qc, deviceId, projectId);
    },
    meta: { silentError: true },
  });
}
