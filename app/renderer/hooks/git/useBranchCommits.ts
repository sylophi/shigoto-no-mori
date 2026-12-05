import { skipToken, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { CommitSummary } from "@shigomori/contracts/schemas";
import { hostKey, hostRead } from "@/lib/queryKeys";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import { useHostView } from "@/hooks/remote/useHostView";

const BRANCH_COMMITS_PAGE_SIZE = 30;

export function useBranchHistory(projectId: string, worktreeId?: string) {
  return useHostView(
    worktreesContract,
    "watchBranchHistory",
    worktreeId === undefined ? null : { projectId, worktreeId },
    "Couldn't read the branch's commits",
  );
}

// HEAD's hash is in the key, so any HEAD movement drops the stale pages.
export function useBranchCommits(
  projectId: string,
  worktreeId: string,
  headHash: string | undefined,
  opts: { query?: string; from?: string; after?: number } = {},
) {
  const { api, deviceId } = useHostScope();
  const page = {
    projectId,
    worktreeId,
    count: BRANCH_COMMITS_PAGE_SIZE,
    query: opts.query,
    from: opts.from,
  };
  return useInfiniteQuery<
    readonly CommitSummary[],
    Error,
    { pages: (readonly CommitSummary[])[]; pageParams: number[] },
    readonly unknown[],
    number
  >({
    queryKey: hostKey(
      deviceId,
      "worktrees",
      "listCommits",
      page,
      headHash,
      opts.after ?? 0,
    ),
    initialPageParam: opts.after ?? 0,
    queryFn: ({ pageParam, signal }) =>
      api.run(api.worktrees.listCommits({ ...page, skip: pageParam }), {
        signal,
      }),
    getNextPageParam: (lastPage, _pages, skipped) =>
      lastPage.length < BRANCH_COMMITS_PAGE_SIZE
        ? undefined
        : skipped + lastPage.length,
    meta: { errorTitle: "Couldn't load the history" },
  });
}

// For a commit none of the page's lists holds (a search's, a deep link's).
export function useCommitSummary(
  projectId: string,
  worktreeId: string | undefined,
  hash: string,
  enabled: boolean,
) {
  return useQuery({
    ...hostRead(
      useHostScope(),
      "worktrees",
      "listCommits",
      worktreeId === undefined
        ? skipToken
        : { projectId, worktreeId, skip: 0, count: 1, from: hash },
    ),
    select: ([commit]) => commit ?? null,
    enabled,
    staleTime: Infinity,
    meta: { errorTitle: "Couldn't read the commit" },
  });
}

// A login GitHub didn't have (an unpushed commit) is asked again after a
// minute.
export function useCommitAuthor(
  projectId: string,
  worktreeId: string | undefined,
  hash: string,
): { email: string | undefined; login: string | null | undefined } {
  const scope = useHostScope();
  const { data: email } = useQuery({
    ...hostRead(
      scope,
      "worktrees",
      "commitAuthorEmail",
      worktreeId === undefined ? skipToken : { projectId, worktreeId, hash },
    ),
    staleTime: Infinity,
    meta: { silentError: true },
  });
  const { data: login } = useQuery({
    ...hostRead(scope, "githubCli", "commitLogin", { projectId, hash }),
    staleTime: (query) => (query.state.data ? Infinity : 60_000),
    meta: { silentError: true },
  });
  return { email, login };
}
