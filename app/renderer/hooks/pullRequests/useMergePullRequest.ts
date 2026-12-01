import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  MergeMethod,
  MergePullRequestResult,
  PullRequestDetail,
} from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { invalidateBranchState } from "../git/useBranches";
import {
  invalidatePullRequestsForProject,
  pullRequestMutationKey,
} from "../projects/useProjectPullRequests";

interface MergeVariables {
  projectId: string;
  // Not on the wire. Kept to find the query key for the cache write.
  branch: string;
  number: number;
  method: MergeMethod;
  stack?: boolean;
}

export function useMergePullRequest() {
  const qc = useQueryClient();
  const { api, keys } = useHostScope();
  return useMutation<MergePullRequestResult, Error, MergeVariables>({
    mutationKey: pullRequestMutationKey(keys),
    mutationFn: ({ projectId, number, method, stack }) =>
      api.run(
        api.githubCli.mergePullRequest({ projectId, number, method, stack }),
      ),
    // Written so the box flips as the spinner stops. Not written ahead: the
    // same click merges or arms depending on GitHub's verdict at that moment.
    onSuccess: ({ outcome }, { projectId, branch, method }) => {
      if (outcome === "queued") return;
      const key = keys.worktreePullRequest(projectId, branch);
      const prev = qc.getQueryData<PullRequestDetail | null>(key);
      if (!prev) return;
      const next: PullRequestDetail =
        outcome === "merged"
          ? { ...prev, state: "MERGED" }
          : { ...prev, autoMerge: method };
      qc.setQueryData<PullRequestDetail | null>(key, next);
    },
    onSettled: (data, _err, { projectId, branch }) => {
      // The project config carries the new lastMergeMethod either way.
      void qc.invalidateQueries({
        queryKey: keys.shigomoriConfig(projectId),
      });
      if (data?.outcome === "auto-merge") {
        // The sidebar's slim map doesn't carry the flag.
        void qc.invalidateQueries({
          queryKey: keys.worktreePullRequest(projectId, branch),
        });
        return;
      }
      // A failure re-reads the same, since gh may have merged before erroring.
      invalidatePullRequestsForProject(qc, keys, projectId);
      invalidateBranchState(qc, keys, projectId);
    },
    // The section shows failures inline.
    meta: { silentError: true },
  });
}
