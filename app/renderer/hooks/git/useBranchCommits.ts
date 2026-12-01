import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  BranchHistory,
  CommitSummary,
} from "@shigomori/contracts/schemas";
import type { QueryKeyRegistry } from "@/lib/queryKeys";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useTreeView } from "@/hooks/worktrees/useWorktreeChanges";

const BRANCH_COMMITS_PAGE_SIZE = 30;

export function useBranchHistory(projectId: string, worktreeId?: string) {
  return useTreeView<BranchHistory>(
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
  const { api, keys } = useHostScope();
  return useInfiniteQuery<
    readonly CommitSummary[],
    Error,
    { pages: (readonly CommitSummary[])[]; pageParams: number[] },
    ReturnType<QueryKeyRegistry["branchCommits"]>,
    number
  >({
    queryKey: keys.branchCommits(projectId, worktreeId, headHash, opts),
    initialPageParam: opts.after ?? 0,
    queryFn: ({ pageParam, signal }) =>
      api.run(
        api.worktrees.listCommits({
          projectId,
          worktreeId,
          skip: pageParam,
          count: BRANCH_COMMITS_PAGE_SIZE,
          query: opts.query,
          from: opts.from,
        }),
        { signal },
      ),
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
  const { api, keys } = useHostScope();
  return useQuery({
    queryKey: keys.commitSummary(projectId, worktreeId, hash),
    queryFn: async ({ signal }) => {
      const [commit] = await api.run(
        api.worktrees.listCommits({
          projectId,
          worktreeId: worktreeId ?? "",
          skip: 0,
          count: 1,
          from: hash,
        }),
        { signal },
      );
      return commit ?? null;
    },
    enabled: enabled && worktreeId !== undefined,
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
  const { api, keys } = useHostScope();
  const { data: email } = useQuery({
    queryKey: keys.commitAuthorEmail(projectId, worktreeId, hash),
    queryFn: ({ signal }) =>
      api.run(
        api.worktrees.commitAuthorEmail({
          projectId,
          worktreeId: worktreeId ?? "",
          hash,
        }),
        { signal },
      ),
    enabled: worktreeId !== undefined,
    staleTime: Infinity,
    meta: { silentError: true },
  });
  const { data: login } = useQuery({
    queryKey: keys.commitLogin(projectId, hash),
    queryFn: ({ signal }) =>
      api.run(api.githubCli.commitLogin({ projectId, hash }), { signal }),
    staleTime: (query) => (query.state.data ? Infinity : 60_000),
    meta: { silentError: true },
  });
  return { email, login };
}
