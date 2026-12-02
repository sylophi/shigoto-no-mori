import { queryOptions, useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead, type ReadScope } from "@/lib/queryKeys";

// Dampened like the carry-over listing, since each read walks the
// checkout's ignored tree on the host.
export function worktreeFolderQuery(
  scope: ReadScope,
  projectId: string,
  worktreeId: string,
  relative: string,
  ruleIgnored: boolean,
) {
  return queryOptions({
    ...hostRead(scope, "sync", "worktreeFolder", {
      projectId,
      worktreeId,
      relative,
      ruleIgnored,
    }),
    staleTime: 15_000,
    meta: { errorTitle: "Couldn't read folder" },
  });
}

export function useWorktreeFolder(
  projectId: string,
  worktreeId: string,
  relative: string,
  ruleIgnored: boolean,
) {
  return useQuery(
    worktreeFolderQuery(
      useHostScope(),
      projectId,
      worktreeId,
      relative,
      ruleIgnored,
    ),
  );
}
