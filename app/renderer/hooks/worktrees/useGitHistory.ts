import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import type {
  GitOperationState,
  MergeBranchResult,
  IntegrateMethod,
  MergePreview,
  ResetHardResult,
  StashEntry,
  Worktree,
} from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import {
  useRefreshTree,
  useTreeView,
  useWorkingTreeWriteBack,
  useWorkingTreeMutation,
} from "./useWorktreeChanges";

type Scope = { projectId: string; worktreeId: string };

export function useRevertCommit() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.revertCommit,
    "Couldn't revert the commit",
  );
}

export function useCherryPick() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.cherryPick,
    "Couldn't cherry-pick the commit",
  );
}

export function useRewordCommit() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.rewordCommit,
    "Couldn't reword the commit",
  );
}

export function useSquashCommit() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.squashCommit,
    "Couldn't squash the commits",
  );
}

export function useWorktreeStashes(worktree: Worktree | undefined) {
  return useTreeView<readonly StashEntry[]>(
    "watchStashes",
    worktree
      ? { projectId: worktree.projectId, worktreeId: worktree.id }
      : null,
    "Couldn't read the stashes",
  );
}

export function useStashChanges() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.stashChanges,
    "Couldn't stash the changes",
  );
}

export function useApplyStash() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.applyStash,
    "Couldn't apply the stash",
  );
}

export function useDropStash() {
  const { api } = useHostScope();
  const refresh = useRefreshTree();
  return useMutation<void, Error, Scope & { hash: string }>({
    mutationFn: (input) => api.run(api.worktrees.dropStash(input)),
    onSettled: (_data, _err, input) => refresh(input),
    meta: { errorTitle: "Couldn't drop the stash" },
  });
}

export function useRestoreStash() {
  const { api } = useHostScope();
  const refresh = useRefreshTree();
  return useMutation<
    void,
    Error,
    Scope & { hash: string; message: string; named: boolean }
  >({
    mutationFn: (input) => api.run(api.worktrees.restoreStash(input)),
    onSettled: (_data, _err, input) => refresh(input),
    meta: { errorTitle: "Couldn't bring the stash back" },
  });
}

export function useWorktreeOperation(worktree: Worktree) {
  return useTreeView<GitOperationState>(
    "watchOperation",
    { projectId: worktree.projectId, worktreeId: worktree.id },
    "Couldn't read the git state",
  );
}

export function useResolveConflict() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.resolveConflict,
    "Couldn't resolve the conflict",
  );
}

export function useContinueOperation() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.continueOperation,
    "Couldn't continue",
  );
}

export function useAbortOperation() {
  return useWorkingTreeMutation(
    (api) => api.worktrees.abortOperation,
    "Couldn't abort",
  );
}

// A ref that names nothing is the dialog's to say, not a toast's.
export function useMergePreview(
  worktree: Worktree,
  ref: string,
  countsOnly = false,
) {
  const { api, keys } = useHostScope();
  const { projectId, id: worktreeId } = worktree;
  return useQuery<MergePreview>({
    queryKey: keys.mergePreview(
      projectId,
      worktreeId,
      ref,
      worktree.recentCommits[0]?.hash,
      countsOnly,
    ),
    queryFn: ref
      ? ({ signal }) =>
          api.run(
            api.worktrees.mergePreview({
              projectId,
              worktreeId,
              ref,
              countsOnly,
            }),
            { signal },
          )
      : skipToken,
    retry: false,
    meta: { silentError: true },
  });
}

// A failure can leave the branch moved too (a squash whose commit a hook
// refused), so the worktree is read again either way.
export function useMergeBranch() {
  const { api } = useHostScope();
  const writeBack = useWorkingTreeWriteBack();
  const refreshTree = useRefreshTree();
  return useMutation<
    MergeBranchResult,
    Error,
    Scope & { ref: string; method: IntegrateMethod; message?: string }
  >({
    mutationFn: (input) => api.run(api.worktrees.mergeBranch(input)),
    onSuccess: (data, vars) => writeBack(vars, data.worktree),
    onError: (_err, vars) => refreshTree(vars),
    meta: { silentError: true },
  });
}

export function useResetHard() {
  const { api } = useHostScope();
  const writeBack = useWorkingTreeWriteBack();
  return useMutation<
    ResetHardResult,
    Error,
    Scope & { ref: string; expectHead?: string }
  >({
    mutationFn: (input) => api.run(api.worktrees.resetHard(input)),
    onSuccess: (data, vars) => writeBack(vars, data.worktree),
    meta: { silentError: true },
  });
}

// Refused once the branch has moved on from `at`.
export function useUndoResetHard() {
  return useWorkingTreeMutation(
    (api) =>
      ({
        previousHead,
        at,
        snapshot,
        ...scope
      }: Scope & {
        previousHead: string;
        at: string;
        snapshot: string | null;
      }) =>
        api.worktrees.resetHard({
          ...scope,
          ref: previousHead,
          expectHead: at,
          restore: snapshot ?? undefined,
        }),
    "Couldn't undo the hard reset",
  );
}
