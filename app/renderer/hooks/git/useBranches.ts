import { type MutationMeta, useMutation } from "@tanstack/react-query";
import { projectsContract } from "@shigomori/contracts/modules/projects";
import type * as Effect from "effect/Effect";
import type { CallInput } from "@/lib/queryKeys";
import { useHostScope, type HostApi } from "@/hooks/remote/useHostScope";
import { useHostView } from "@/hooks/remote/useHostView";

export function useBranches(projectId: string | null) {
  return useHostView(
    projectsContract,
    "watchBranches",
    projectId === null ? null : { projectId },
    "Couldn't list branches",
  );
}

export function useBranchMutation<
  Input extends { projectId: string },
  Result = void,
>(
  mutationFn: (api: HostApi, input: Input) => Effect.Effect<Result, unknown>,
  meta: MutationMeta,
) {
  const { api } = useHostScope();
  return useMutation<Result, Error, Input>({
    mutationFn: (input) => api.run(mutationFn(api, input)),
    meta,
  });
}

export function useCreateBranch() {
  return useBranchMutation<CallInput<"branches", "create">>(
    (api, input) => api.branches.create(input),
    { errorTitle: "Couldn't create branch" },
  );
}

export function useRenameAnyBranch() {
  return useBranchMutation<CallInput<"branches", "rename">>(
    (api, input) => api.branches.rename(input),
    { errorTitle: "Couldn't rename the branch" },
  );
}

export function useDeleteBranch() {
  // BranchRow's confirm modal swaps into a force-delete prompt on failure.
  return useBranchMutation<CallInput<"branches", "delete">>(
    (api, input) => api.branches.delete(input),
    { silentError: true },
  );
}
