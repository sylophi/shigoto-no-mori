import { useProjectNav } from "@/hooks/projects/useProjectNav";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { worktreeListKey, worktreesAtom } from "@/hooks/worktrees/useWorktrees";
import { firstValueOf, useRegistry } from "@/lib/runtime/viewHooks";

// Best-effort: if listing fails, the project is added either way.
export function useOpenAddedProject(): (projectId: string) => Promise<void> {
  const registry = useRegistry();
  const scope = useHostScope();
  const worktreeNav = useWorktreeNav();
  const projectNav = useProjectNav();
  return async (projectId) => {
    const worktrees = await firstValueOf(
      registry,
      worktreesAtom(worktreeListKey(scope.deviceId, projectId)),
    );
    if (worktrees === undefined) return;
    // A bare repo has no primary checkout, so offer worktree creation instead.
    const primary = worktrees.find((w) => w.isPrimary);
    if (primary) worktreeNav.toWorktree(projectId, primary.id);
    else projectNav.toProjectPage("new", projectId);
  };
}
