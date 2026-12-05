import { queryOptions, useQuery, skipToken } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead, type ReadScope } from "@/lib/queryKeys";
import { type ChangedFile, isUntracked } from "@shigomori/contracts/schemas";
import { changedFilePaths } from "@shigomori/ui/views/diff/changesControls.ts";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import { useHostView } from "@/hooks/remote/useHostView";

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
  return useHostView(
    worktreesContract,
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

export function useBranchDiff(
  projectId: string,
  worktreeId: string | undefined,
  base: string | undefined,
) {
  return useHostView(
    worktreesContract,
    "watchBranchDiff",
    worktreeId ? { projectId, worktreeId, base } : null,
    "Couldn't compute diff",
  );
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
