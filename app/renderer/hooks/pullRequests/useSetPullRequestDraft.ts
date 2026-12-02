import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { pullRequestWriteKey } from "@/hooks/worktrees/useWorktreePullRequest";
import { invalidatePullRequestsForProject } from "../projects/useProjectPullRequests";
import { optimisticPullRequestDetail } from "./optimisticPullRequestDetail";

interface SetDraftVariables {
  projectId: string;
  branch: string;
  number: number;
  draft: boolean;
}

export function useSetPullRequestDraft() {
  const qc = useQueryClient();
  const { api, deviceId } = useHostScope();
  return useMutation({
    mutationKey: pullRequestWriteKey(deviceId),
    mutationFn: ({ projectId, number, draft }: SetDraftVariables) =>
      api.run(api.githubCli.setPullRequestDraft({ projectId, number, draft })),
    ...optimisticPullRequestDetail<SetDraftVariables>(
      qc,
      deviceId,
      (prev, { draft }) => ({
        ...prev,
        isDraft: draft,
        // gh recomputes mergeable state after the flip, which we can't
        // predict, so it reads UNKNOWN until the refetch settles.
        mergeState: draft ? "DRAFT" : "UNKNOWN",
      }),
    ),
    onSettled: (_data, _err, vars) => {
      void invalidatePullRequestsForProject(qc, deviceId, vars.projectId);
    },
    meta: { silentError: true },
  });
}
