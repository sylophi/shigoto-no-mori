// `worktree` is undefined while the list is pending, when it failed, and
// when the target is gone. `missing` tells those apart.
import { useWorktreeWasDeleted } from "@/hooks/worktrees/useWorktreeWasDeleted";
import { useWorktrees } from "@/hooks/worktrees/useWorktrees";
import {
  useScopedWorktreeParams,
  useWorktreeNav,
} from "@/hooks/worktrees/useWorktreeNav";

export function useRouteWorktree() {
  const params = useScopedWorktreeParams();
  const nav = useWorktreeNav();
  const {
    data: worktrees = [],
    isPending,
    isError,
    refetch,
  } = useWorktrees(params.projectId);
  const worktree = worktrees.find((w) => w.id === params.worktreeId);
  const deleted = useWorktreeWasDeleted(params.worktreeId, worktree);
  const goBack = () => nav.toWorktree(params.projectId, params.worktreeId);
  return {
    ...params,
    nav,
    worktree,
    worktrees,
    goBack,
    missing: { isPending, isError, deleted, refetch, onBack: goBack },
  };
}
