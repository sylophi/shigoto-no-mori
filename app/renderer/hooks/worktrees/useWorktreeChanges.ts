import { queryOptions, useMutation } from "@tanstack/react-query";
import type {
  CommitChangesResult,
  CommitPicks,
} from "@shigomori/contracts/schemas";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type * as Effect from "effect/Effect";
import { useHostScope, type HostApi } from "@/hooks/remote/useHostScope";
import { useHostView } from "@/hooks/remote/useHostView";
import { EMPTY_DRAFT, setCommitDraft } from "@/store/commitDraft";
import { hostRead, type ReadScope } from "@/lib/queryKeys";

export function useWorktreeChanges(projectId: string, worktreeId: string) {
  return useHostView(
    worktreesContract,
    "watchChangeStatus",
    { projectId, worktreeId },
    "Couldn't read change status",
  );
}

export function useFileHunks(
  projectId: string,
  worktreeId: string,
  path: string | undefined,
) {
  return useHostView(
    worktreesContract,
    "watchFileHunks",
    path === undefined ? null : { projectId, worktreeId, path },
    "Couldn't read the file's hunks",
  );
}

export function useDiscardHunks() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.discardHunks,
    "Couldn't discard the change",
  );
}

// The host shows what the change left, its row and its tree, before it
// answers (EFFECT.md, section 10).
export function useWorkingTreeMutation<
  Input extends { projectId: string; worktreeId: string },
  Result,
>(
  call: (api: HostApi) => (input: Input) => Effect.Effect<Result, unknown>,
  errorTitle: string,
) {
  const { api } = useHostScope();
  return useMutation<Result, Error, Input>({
    mutationFn: (input) => api.run(call(api)(input)),
    meta: { errorTitle },
  });
}

interface CommitInput extends CommitPicks {
  projectId: string;
  worktreeId: string;
  summary?: string;
  description?: string;
  amend?: boolean;
}

export function useCommitChanges() {
  const { api, deviceId } = useHostScope();
  return useMutation<CommitChangesResult, Error, CommitInput>({
    mutationFn: (input) => api.run(api.worktrees.commit(input)),
    onSuccess: (_data, vars) => {
      // Cleared here in case the user left the page. Summary is absent on
      // amends that keep HEAD's message.
      if (vars.summary !== undefined) {
        setCommitDraft(
          {
            deviceId,
            projectId: vars.projectId,
            worktreeId: vars.worktreeId,
          },
          EMPTY_DRAFT,
        );
      }
    },
    // Composer renders full hook and git errors inline.
    meta: { silentError: true },
  });
}

export function useDiscardChanges() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.discardChanges,
    "Couldn't discard changes",
  );
}

export function useRestoreDiscard() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.restoreDiscard,
    "Couldn't restore the discarded changes",
  );
}

export function commitMessageQueryOptions(
  scope: ReadScope,
  projectId: string,
  worktreeId: string,
  hash: string,
) {
  return queryOptions({
    ...hostRead(scope, "worktrees", "commitMessage", {
      projectId,
      worktreeId,
      hash,
    }),
    staleTime: Infinity,
    meta: { errorTitle: "Couldn't read the last commit's message" },
  });
}

export function useResetSoft() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.resetSoft,
    "Couldn't undo the commit",
  );
}
