import {
  type MutationMeta,
  useMutation,
  useQuery,
  useQueryClient,
  skipToken,
} from "@tanstack/react-query";
import { refreshQueries } from "@/lib/askAgain";
import type * as Effect from "effect/Effect";
import { type CallInput, hostKey, hostRead } from "@/lib/queryKeys";
import { useHostScope, type HostApi } from "@/hooks/remote/useHostScope";
import { useRefreshTree } from "@/hooks/worktrees/useWorktreeChanges";

export function useBranches(projectId: string | null) {
  return useQuery({
    ...hostRead(
      useHostScope(),
      "projects",
      "listBranches",
      projectId === null ? skipToken : { projectId },
    ),
    meta: { errorTitle: "Couldn't list branches" },
  });
}

// The default branch depends on which refs exist, so it goes with them.
export function invalidateBranchState(
  queryClient: ReturnType<typeof useQueryClient>,
  deviceId: string,
  projectId: string,
) {
  for (const call of ["listBranches", "defaultBranch"] as const) {
    refreshQueries(queryClient, {
      queryKey: hostKey(deviceId, "projects", call, { projectId }),
    });
  }
}

export function useBranchMutation<
  Input extends { projectId: string },
  Result = void,
>(
  mutationFn: (api: HostApi, input: Input) => Effect.Effect<Result, unknown>,
  meta: MutationMeta,
) {
  const queryClient = useQueryClient();
  const { api, deviceId } = useHostScope();
  const refreshTree = useRefreshTree();
  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- onSuccess delegates to invalidateBranchState which fans out to two refreshQueries calls
  return useMutation<Result, Error, Input>({
    mutationFn: (input) => api.run(mutationFn(api, input)),
    onSuccess: (_data, vars) => {
      invalidateBranchState(queryClient, deviceId, vars.projectId);
      // A checkout moves the worktree's tree, its history among it.
      if ("worktreeId" in vars && typeof vars.worktreeId === "string") {
        refreshTree({ projectId: vars.projectId, worktreeId: vars.worktreeId });
      }
    },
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
