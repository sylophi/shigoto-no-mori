import { notifyError } from "@/lib/toast";
import { useProjectNav } from "@/hooks/projects/useProjectNav";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useCreateWorktree } from "./useWorktreeMutations";
import { useWorktreeNav } from "./useWorktreeNav";

export const wantsCreateForm = (event: {
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}) => event.shiftKey || event.metaKey || event.ctrlKey;

export function useQuickCreateWorktree() {
  const { api } = useHostScope();
  const { toWorktree } = useWorktreeNav();
  const { toProjectPage } = useProjectNav();
  const create = useCreateWorktree();

  // Resolves true once on the new worktree's page, false when it failed or
  // was already under way.
  const quickCreate = async (
    projectId: string,
    branchName?: string,
    base?: string,
  ): Promise<boolean> => {
    if (create.isPending) return false;
    let from = base;
    if (from === undefined) {
      try {
        from = await api.run(api.projects.defaultBranch({ projectId }));
      } catch (err) {
        notifyError("Couldn't resolve the default branch", err);
        return false;
      }
    }
    try {
      const { worktree } = await create.mutateAsync({
        projectId,
        branchName,
        base: from,
      });
      toWorktree(projectId, worktree.id);
      return true;
    } catch {
      // The create mutation's meta already toasts this failure.
      return false;
    }
  };

  const openCreateForm = (projectId: string, onDevice?: string) => {
    toProjectPage("new", projectId, onDevice);
  };

  const createFrom = (event: React.MouseEvent, projectId: string) => {
    if (wantsCreateForm(event)) {
      openCreateForm(projectId);
    } else {
      void quickCreate(projectId);
    }
  };

  return {
    quickCreate,
    openCreateForm,
    createFrom,
    isPending: create.isPending,
  };
}
