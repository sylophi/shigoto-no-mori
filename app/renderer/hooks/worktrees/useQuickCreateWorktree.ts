import { useMutation } from "@tanstack/react-query";
import { projectsContract } from "@shigomori/contracts/modules/projects";
import { notifyError } from "@/lib/toast";
import { useProjectNav } from "@/hooks/projects/useProjectNav";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostView } from "@/hooks/remote/useHostView";
import { useRegistry, valueOrFailureOf } from "@/lib/runtime/viewHooks";
import {
  type CreateWorktreeInput,
  useCreateWorktree,
} from "./useWorktreeMutations";
import { useWorktreeNav } from "./useWorktreeNav";

export const wantsCreateForm = (event: {
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}) => event.shiftKey || event.metaKey || event.ctrlKey;

export function useQuickCreateWorktree() {
  const { deviceId } = useHostScope();
  const registry = useRegistry();
  const { toWorktree } = useWorktreeNav();
  const { toProjectPage } = useProjectNav();
  const create = useCreateWorktree();
  // The wait for the default branch is part of the create, so one click is
  // one pending create.
  const quick = useMutation({
    mutationFn: async (input: CreateWorktreeInput) =>
      create.mutateAsync({
        ...input,
        base:
          input.base ??
          (await valueOrFailureOf(
            registry,
            hostView(deviceId, projectsContract, "watchDefaultBranch", {
              projectId: input.projectId,
            }),
          ).catch((error: unknown) => {
            notifyError("Couldn't resolve the default branch", error);
            throw error;
          })),
      }),
    meta: { silentError: true },
  });

  // Resolves true once on the new worktree's page, false when it failed or
  // was already under way.
  const quickCreate = async (
    projectId: string,
    branchName?: string,
    base?: string,
  ): Promise<boolean> => {
    if (quick.isPending) return false;
    try {
      const { worktree } = await quick.mutateAsync({
        projectId,
        branchName,
        base,
      });
      toWorktree(projectId, worktree.id);
      return true;
    } catch {
      // Either failure has already been toasted.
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
    isPending: quick.isPending,
  };
}
