import {
  useIsMutating,
  useMutation,
  useQueryClient,
  useMutationState,
} from "@tanstack/react-query";
import type { StackCleanupFailure } from "@shigomori/ui/views/worktreeDetail/pullRequests/ClosedPullRequestBoxView.tsx";
import {
  canSetAutoPull,
  type CreateWorktreeResult,
  type DeleteWorktreeResult,
  isManagedWorktree,
  type PullRequestDetail,
  type Worktree,
} from "@shigomori/contracts/schemas";
import {
  errorMessageOf,
  isCommandRefusedError,
} from "@shigomori/contracts/errors";
import type { ReadyStackCleanupDevice } from "@/hooks/pullRequests/useStackCleanup";
import type * as Effect from "effect/Effect";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { hostKey, worktreeReadsOn } from "@/lib/queryKeys";
import { worktreePullRequestKey } from "@/hooks/worktrees/useWorktreePullRequest";
import { useRegistry } from "@/lib/runtime/viewHooks";
import { useShowAppTerminal } from "@/hooks/launchers/useLaunchers";
import {
  changeWorktreeRow,
  forgetWorktreeViews,
  whenWorktreeListed,
} from "@/hooks/worktrees/useWorktrees";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import { scriptRunsOf } from "@/hooks/scripts/scriptRuns";
import { useWorktreeRemoving } from "@/hooks/worktrees/useWorktreeLifecycle";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { isOwnPullRequest } from "@shigomori/ui/lib/worktreeTitle.ts";
import type { QueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import {
  forgetWorktreeStores,
  moveWorktreeStores,
} from "@/store/worktreeState";
// oxlint-disable-next-line import/no-unassigned-import -- a store joins forget and move as it loads, and stored drafts go even before their page loads
import "@/store/commitDraft";

interface CreateWorktreeInput {
  projectId: string;
  worktreeName?: string;
  branchName?: string;
  base?: string;
  checkout?: boolean;
}

// Callers open the row's page on the answer, so the answer waits for this
// window's list to name it.
function useWhenListed() {
  const registry = useRegistry();
  const { deviceId } = useHostScope();
  return <Result>(rowOf: (result: Result) => Worktree) =>
    (result: Result) =>
      whenWorktreeListed(registry, deviceId, rowOf(result)).then(() => result);
}

export function useCreateWorktree() {
  const { api } = useHostScope();
  const whenListed = useWhenListed();
  return useMutation<CreateWorktreeResult, Error, CreateWorktreeInput>({
    mutationFn: (input) =>
      api
        .run(api.worktrees.create(input))
        .then(whenListed((result) => result.worktree)),
    meta: { errorTitle: "Couldn't create the worktree" },
  });
}

interface CreateWorktreeFromPullRequestInput {
  projectId: string;
  worktreeName?: string;
  number: number;
  cloneFiles?: boolean;
}

export function useCreateWorktreeFromPullRequest() {
  const queryClient = useQueryClient();
  const { api, deviceId } = useHostScope();
  const whenListed = useWhenListed();
  return useMutation<
    CreateWorktreeResult,
    Error,
    CreateWorktreeFromPullRequestInput
  >({
    mutationFn: async ({ projectId, worktreeName, number, cloneFiles }) => {
      const { branch } = await api.run(
        api.githubCli.resolvePullRequestCheckout({ projectId, number }),
      );
      return api
        .run(
          api.worktrees.create({
            projectId,
            worktreeName,
            base: branch,
            checkout: true,
            cloneFiles,
          }),
        )
        .then(whenListed((result) => result.worktree));
    },
    onSuccess: (_result, vars) =>
      queryClient.invalidateQueries({
        queryKey: hostKey(deviceId, "projects", "listBranches", {
          projectId: vars.projectId,
        }),
      }),
    meta: { errorTitle: "Couldn't check out pull request" },
  });
}

interface ConvertExternalWorktreeInput {
  projectId: string;
  worktreeId: string;
  force: boolean;
}

// Tracked so the detail page waits for an in-flight rename instead of
// navigating away.
const renameKey = (deviceId: string) => ["rename-worktree", deviceId] as const;

export function useRenamingWorktree(
  deviceId: string,
  worktreeId: string,
): boolean {
  return useMutationState({
    filters: { mutationKey: renameKey(deviceId), status: "pending" },
    select: (mutation) =>
      (mutation.state.variables as { worktreeId?: string } | undefined)
        ?.worktreeId,
  }).includes(worktreeId);
}

function useReplaceWorktree<
  Input extends { projectId: string; worktreeId: string },
  Result,
>(
  call: (api: HostApi, input: Input) => Effect.Effect<Result, unknown>,
  rowOf: (result: Result) => Worktree,
  // Default silent because callers render per-row errors inline.
  meta: Record<string, unknown> = { silentError: true },
  follow = false,
) {
  const queryClient = useQueryClient();
  const registry = useRegistry();
  const router = useRouter();
  const nav = useWorktreeNav();
  const { api, deviceId } = useHostScope();
  const whenListed = useWhenListed();
  return useMutation<Result, Error, Input, { from: string }>({
    ...(follow ? { mutationKey: renameKey(deviceId) } : {}),
    mutationFn: (input) => api.run(call(api, input)).then(whenListed(rowOf)),
    onMutate: () => ({ from: router.state.location.pathname }),
    onSuccess: (result, vars, context) => {
      const row = rowOf(result);
      moveWorktreeState(
        queryClient,
        registry,
        deviceId,
        vars.projectId,
        vars.worktreeId,
        row.id,
      );
      if (follow && router.state.location.pathname === context?.from) {
        nav.toWorktree(row.projectId, row.id, true);
      }
    },
    meta,
  });
}

export function useConvertExternalWorktree() {
  return useReplaceWorktree<ConvertExternalWorktreeInput, CreateWorktreeResult>(
    (api, input) => api.worktrees.convertExternal(input),
    (result) => result.worktree,
  );
}

interface RelocateWorktreeInput {
  projectId: string;
  worktreeId: string;
  destinationPath: string;
}

export function useRelocateWorktree() {
  return useReplaceWorktree<RelocateWorktreeInput, Worktree>(
    (api, input) => api.worktrees.relocate(input),
    (worktree) => worktree,
  );
}

interface RenameWorktreeInput {
  projectId: string;
  worktreeId: string;
  name: string;
}

export function useRenameWorktree() {
  return useReplaceWorktree<RenameWorktreeInput, Worktree>(
    (api, input) => api.worktrees.rename(input),
    (worktree) => worktree,
    { errorTitle: "Couldn't rename worktree" },
    true,
  );
}

interface DeleteWorktreeInput {
  projectId: string;
  worktreeId: string;
  force?: boolean;
  skipCleanup?: boolean;
}

// Device-scoped because worktree ids are path hashes that can collide across
// machines.
const deleteWorktreeMutationKey = (deviceId: string) =>
  ["delete-worktree", deviceId] as const;

type DeleteVariables = { worktreeId?: string; worktreeIds?: readonly string[] };

const deleteFilters = (deviceId: string, worktreeId: string) => ({
  mutationKey: deleteWorktreeMutationKey(deviceId),
  predicate: (m: { state: { variables: unknown } }) => {
    const variables = m.state.variables as DeleteVariables | undefined;
    return (
      variables?.worktreeId === worktreeId ||
      (variables?.worktreeIds?.includes(worktreeId) ?? false)
    );
  },
});

// Called on a removal's confirmed answer and again as the host announces it
// (`followRemoval`): the push is not replayed to a link that was down for it,
// and forgetting twice changes nothing.
export function forgetDeletedWorktrees(
  queryClient: QueryClient,
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  projectId: string,
  worktreeIds: readonly string[],
): void {
  for (const worktreeId of worktreeIds) {
    forgetWorktreeState(queryClient, registry, deviceId, projectId, worktreeId);
  }
}

function forgetWorktreeState(
  queryClient: QueryClient,
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  projectId: string,
  worktreeId: string,
): void {
  scriptRunsOf(registry, deviceId).clearForWorktree(worktreeId);
  const cache = queryClient.getQueryCache();
  for (const query of cache.findAll({
    predicate: worktreeReadsOn(deviceId, worktreeId),
  })) {
    // Reset active queries instead of removing them so mounted readers do not
    // refetch the deleted worktree.
    if (query.isActive()) query.reset();
    else cache.remove(query);
  }
  forgetWorktreeViews(deviceId, worktreeId);
  forgetWorktreeStores({ deviceId, projectId, worktreeId });
}

function moveWorktreeState(
  queryClient: QueryClient,
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  projectId: string,
  from: string,
  to: string,
): void {
  moveWorktreeStores(
    { deviceId, projectId, worktreeId: from },
    { deviceId, projectId, worktreeId: to },
  );
  forgetWorktreeState(queryClient, registry, deviceId, projectId, from);
}

// The delete stays pending until this window's list drops the row, which is
// when its page leaves.
export function useDeleteWorktree() {
  const queryClient = useQueryClient();
  const registry = useRegistry();
  const { api, deviceId } = useHostScope();
  return useMutation<DeleteWorktreeResult, Error, DeleteWorktreeInput>({
    mutationKey: deleteWorktreeMutationKey(deviceId),
    mutationFn: async (input) => {
      const result = await api.run(api.worktrees.delete(input));
      if (result.ok) {
        forgetDeletedWorktrees(
          queryClient,
          registry,
          deviceId,
          input.projectId,
          [input.worktreeId],
        );
        await whenWorktreeListed(
          registry,
          deviceId,
          { projectId: input.projectId, id: input.worktreeId },
          false,
        );
      }
      return result;
    },
    // Detail page shows a force-delete prompt on failure.
    meta: { silentError: true },
  });
}

export interface StackCleanupOutcome {
  removed: Map<string, readonly string[]>;
  failures: StackCleanupFailure[];
}

export interface StackCleanupInput {
  devices: readonly ReadyStackCleanupDevice[];
  // Used by deleteFilters via mutation variables to match pending stack deletes
  // on this device.
  worktreeIds: readonly string[];
  force?: boolean;
  skipCleanup?: boolean;
}

export function useDeleteStackWorktrees() {
  const queryClient = useQueryClient();
  const registry = useRegistry();
  const { deviceId } = useHostScope();
  return useMutation<StackCleanupOutcome, Error, StackCleanupInput>({
    mutationKey: deleteWorktreeMutationKey(deviceId),
    mutationFn: async ({ devices, force, skipCleanup }) => {
      const outcome: StackCleanupOutcome = { removed: new Map(), failures: [] };
      await Promise.all(
        devices.map(async (device) => {
          try {
            const result = await device.api.run(
              device.api.worktrees.deleteStack({
                projectId: device.projectId,
                worktreeId: device.target.id,
                force,
                skipCleanup,
              }),
            );
            outcome.removed.set(device.deviceId, result.removed);
            forgetDeletedWorktrees(
              queryClient,
              registry,
              device.deviceId,
              device.projectId,
              result.removed,
            );
            if (!result.ok) {
              outcome.failures.push({
                label: device.label,
                message: "a cleanup script failed, so a worktree stayed",
                kind: "cleanup",
              });
            }
          } catch (error) {
            outcome.failures.push({
              label: device.label,
              message: errorMessageOf(error),
              kind: isCommandRefusedError(error) ? "refused" : "error",
            });
          }
        }),
      );
      return outcome;
    },
    meta: { silentError: true },
  });
}

export function useIsDeletingWorktree(
  worktreeId: string,
  deviceId?: string,
): boolean {
  const scope = useHostScope();
  const onDevice = deviceId ?? scope.deviceId;
  const removing = useWorktreeRemoving(worktreeId, onDevice);
  return useIsMutating(deleteFilters(onDevice, worktreeId)) > 0 || removing;
}

type WorktreeVars = { projectId: string; worktreeId: string };
type AgentSessionVars = WorktreeVars & { harness: string; session: string };
type RowMutationScope = {
  api: HostApi;
  queryClient: QueryClient;
  deviceId: string;
};

function useWorktreeRowMutation<V extends WorktreeVars>(
  call: (api: HostApi, input: V) => Effect.Effect<Worktree, unknown>,
  patch: (worktree: Worktree, input: V) => Worktree,
  errorTitle: string,
  afterSuccess?: (
    scope: RowMutationScope,
    input: V,
    worktree: Worktree,
  ) => void,
) {
  const registry = useRegistry();
  const queryClient = useQueryClient();
  const { api, deviceId } = useHostScope();
  return useMutation<Worktree, Error, V>({
    mutationFn: async (input) => {
      const change = changeWorktreeRow(
        registry,
        deviceId,
        input.projectId,
        input.worktreeId,
        (w) => patch(w, input),
      );
      try {
        const worktree = await api.run(call(api, input));
        change.answered();
        return worktree;
      } catch (error) {
        change.failed();
        throw error;
      }
    },
    onSuccess: (data, vars) =>
      afterSuccess?.({ api, queryClient, deviceId }, vars, data),
    meta: { errorTitle },
  });
}

export function useSetShelved() {
  return useWorktreeRowMutation(
    (api, input: WorktreeVars & { shelved: boolean }) =>
      api.worktrees.setShelved(input),
    (w, { shelved }) => ({ ...w, shelved }),
    "Couldn't update shelved state",
  );
}

export function useWorktreeSwitches(worktree: Worktree, busy: boolean) {
  const setAutoPull = useSetAutoPull();
  const setShelved = useSetShelved();
  const target = { projectId: worktree.projectId, worktreeId: worktree.id };
  const can = canSetAutoPull(worktree);
  return {
    autoPull: {
      checked: worktree.autoPull,
      can,
      disabled: !can || busy || setAutoPull.isPending,
      onChange: (autoPull: boolean) =>
        setAutoPull.mutate({ ...target, autoPull }),
    },
    shelve: isManagedWorktree(worktree)
      ? {
          checked: worktree.shelved,
          disabled: busy || setShelved.isPending,
          onChange: (shelved: boolean) =>
            setShelved.mutate({ ...target, shelved }),
        }
      : undefined,
  };
}

export function useSetBase() {
  return useWorktreeRowMutation(
    (api, input: WorktreeVars & { base: string | null }) =>
      api.worktrees.setBase(input),
    (w) => w,
    "Couldn't set the base branch",
  );
}

export function useDescribeWorktree(errorTitle: string) {
  return useWorktreeRowMutation(
    (api, input: WorktreeVars & { title?: string; description?: string }) =>
      api.worktrees.describe(input),
    (w) => w,
    errorTitle,
    (
      { queryClient, deviceId },
      { projectId, title, description },
      worktree,
    ) => {
      const key = worktreePullRequestKey(deviceId, projectId, worktree.branch);
      const pr = queryClient.getQueryData<PullRequestDetail | null>(key);
      if (pr?.state !== "OPEN" || !isOwnPullRequest(worktree, pr)) return;
      const edited = {
        ...pr,
        title: title ?? pr.title,
        body: description ?? pr.body,
        bodySource: description ?? pr.bodySource,
      };
      queryClient.setQueryData(key, edited);
      void queryClient.invalidateQueries({ queryKey: key, exact: true });
    },
  );
}

export function useIdleAgents() {
  return useWorktreeRowMutation(
    (api, input: WorktreeVars) => api.worktrees.idleAgents(input),
    (w) => ({
      ...w,
      agentWorking: false,
      agentSessions: w.agentSessions?.map((s) => ({
        ...s,
        state: "idle" as const,
      })),
    }),
    "Couldn't mark the agents idle",
  );
}

export function useUnbindAgent() {
  return useWorktreeRowMutation(
    (api, input: AgentSessionVars) => api.worktrees.unbindAgent(input),
    (w, { harness, session }) => {
      const agentSessions = (w.agentSessions ?? []).filter(
        (s) => s.harness !== harness || s.session !== session,
      );
      return {
        ...w,
        agentSessions,
        agentWorking: agentSessions.some((s) => s.state === "working"),
      };
    },
    "Couldn't unbind the agent session",
  );
}

export function useResumeAgent() {
  const { api } = useHostScope();
  const show = useShowAppTerminal();
  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- by design: resuming opens a terminal and leaves the session's binding as it was
  return useMutation<void, Error, AgentSessionVars>({
    mutationFn: (input) =>
      api
        .run(api.worktrees.resumeAgent(input))
        .then((launched) => show(input, launched)),
    meta: { errorTitle: "Couldn't resume the agent session" },
  });
}

// Trigger an immediate refresh so newly marked worktrees fast-forward without
// waiting for the sweep.
function useSetAutoPull() {
  return useWorktreeRowMutation(
    (api, input: WorktreeVars & { autoPull: boolean }) =>
      api.worktrees.setAutoPull(input),
    (w, { autoPull }) => ({ ...w, autoPull }),
    "Couldn't update auto-pull",
    ({ api }, input) => {
      if (input.autoPull)
        void api.run(api.git.refreshProject({ projectId: input.projectId }));
    },
  );
}
