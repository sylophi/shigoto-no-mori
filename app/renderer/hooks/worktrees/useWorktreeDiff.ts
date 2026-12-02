import { queryOptions, useQuery, skipToken } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead, type ReadScope } from "@/lib/queryKeys";
import { type ChangedFile, isUntracked } from "@shigomori/contracts/schemas";
import { changedFilePaths } from "@shigomori/ui/views/diff/changesControls.ts";
import { useTreeView } from "@/hooks/worktrees/useWorktreeChanges";

export function fileDiffInput(
  projectId: string,
  worktreeId: string,
  file: ChangedFile,
) {
  return {
    projectId,
    worktreeId,
    paths: changedFilePaths(file),
    untracked: isUntracked(file),
  };
}

export function useFileDiff(
  projectId: string,
  worktreeId: string,
  file: ChangedFile | null,
) {
  return useTreeView<string>(
    "watchFileDiff",
    file && fileDiffInput(projectId, worktreeId, file),
    "Couldn't compute diff",
  );
}

export function commitDiffQuery(
  scope: ReadScope,
  projectId: string,
  worktreeId: string | undefined,
  hash: string,
) {
  return queryOptions({
    ...hostRead(
      scope,
      "worktrees",
      "commitDiff",
      worktreeId && hash.length > 0
        ? { projectId, worktreeId, hash }
        : skipToken,
    ),
    staleTime: Infinity,
    meta: { errorTitle: "Couldn't compute diff" },
  });
}

export function useCommitDiff(
  projectId: string,
  worktreeId: string | undefined,
  hash: string,
) {
  return useQuery(commitDiffQuery(useHostScope(), projectId, worktreeId, hash));
}

// Read afresh on each visit: the branch moves.
export function useBranchDiff(
  projectId: string,
  worktreeId: string | undefined,
  base: string | undefined,
) {
  return useQuery({
    ...hostRead(
      useHostScope(),
      "worktrees",
      "branchDiff",
      worktreeId ? { projectId, worktreeId, base } : skipToken,
    ),
    staleTime: 0,
    meta: { errorTitle: "Couldn't compute diff" },
  });
}

export function stashDiffQuery(
  scope: ReadScope,
  projectId: string,
  worktreeId: string | undefined,
  hash: string,
) {
  return queryOptions({
    ...hostRead(
      scope,
      "worktrees",
      "stashDiff",
      worktreeId && hash ? { projectId, worktreeId, hash } : skipToken,
    ),
    staleTime: Infinity,
    meta: { errorTitle: "Couldn't read the stash" },
  });
}

export function useStashDiff(
  projectId: string,
  worktreeId: string | undefined,
  hash: string,
) {
  return useQuery(stashDiffQuery(useHostScope(), projectId, worktreeId, hash));
}
