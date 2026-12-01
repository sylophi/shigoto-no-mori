import { queryOptions, useMutation } from "@tanstack/react-query";
import type {
  ChangedFile,
  CommitChangesResult,
  CommitPicks,
  FileHunks,
  CommitMessage,
  DiscardChangesResult,
  LineChange,
  ResetSoftResult,
  Worktree,
} from "@shigomori/contracts/schemas";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type * as Effect from "effect/Effect";
import { useEffect } from "react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  useHostScope,
  type HostApi,
  type HostScope,
} from "@/hooks/remote/useHostScope";
import { EMPTY_DRAFT, setCommitDraft } from "@/store/commitDraft";
import { onWindowFocus } from "@/lib/focus";
import {
  type LiveViewState,
  useRegistry,
  useView,
  useViewErrorToast,
} from "@/lib/runtime/viewHooks";
import { hostViewAtom } from "@/lib/runtime/atoms";
import {
  worktreeViewGeneration,
  writeBackWorktree,
} from "@/hooks/worktrees/useWorktrees";

type TreeView =
  | "watchChangeStatus"
  | "watchFileDiff"
  | "watchFileHunks"
  | "watchOperation"
  | "watchBranchHistory"
  | "watchStashes";

const treeViewAtom = Atom.family((key: string) => {
  const { deviceId, view, input } = JSON.parse(key) as {
    deviceId: string;
    view: TreeView;
    input: never;
  };
  return hostViewAtom({
    deviceId,
    view: (api) => api.view(worktreesContract, view, input),
    // Short idle TTL so switching back to a file is instant without keeping
    // reviewed files open.
    ...(view === "watchFileDiff" || view === "watchFileHunks"
      ? { idle: "5 seconds" }
      : {}),
  });
});

export function treeView<A>(
  deviceId: string,
  view: TreeView,
  input: { readonly worktreeId: string; readonly [key: string]: unknown },
) {
  return treeViewAtom(
    JSON.stringify({
      deviceId,
      view,
      input,
      generation: worktreeViewGeneration(deviceId, input.worktreeId),
    }),
  ) as Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
}

export function useTreeView<A>(
  view: TreeView,
  input: {
    readonly worktreeId: string;
    readonly [key: string]: unknown;
  } | null,
  failed: string,
): LiveViewState<A> {
  const { deviceId, hasHost } = useHostScope();
  const registry = useRegistry();
  const atom =
    hasHost && input !== null ? treeView<A>(deviceId, view, input) : null;
  const state = useView(atom);
  useViewErrorToast(state, failed);
  // Retry failed views on window focus.
  const ended = state.error !== null;
  useEffect(
    () =>
      ended && atom !== null
        ? onWindowFocus((focused) => {
            // Guard before registry.get because hide can fire after registry
            // disposal.
            if (!focused) return;
            const result = registry.get(atom);
            if (AsyncResult.isFailure(result) && !result.waiting) {
              registry.refresh(atom);
            }
          })
        : undefined,
    [ended, atom, registry],
  );
  return state;
}

export function useWorktreeChanges(projectId: string, worktreeId: string) {
  return useTreeView<readonly ChangedFile[]>(
    "watchChangeStatus",
    { projectId, worktreeId },
    "Couldn't read change status",
  );
}

function refreshChanges(
  api: HostApi,
  scope: { projectId: string; worktreeId: string },
): void {
  void api.run(api.worktrees.refreshChangeStatus(scope)).catch(() => undefined);
}

export function useFileHunks(
  projectId: string,
  worktreeId: string,
  path: string | undefined,
) {
  return useTreeView<FileHunks>(
    "watchFileHunks",
    path === undefined ? null : { projectId, worktreeId, path },
    "Couldn't read the file's hunks",
  );
}

export function useDiscardHunks() {
  return useWorkingTreeMutation<
    {
      projectId: string;
      worktreeId: string;
      path: string;
      changes: LineChange[];
    },
    DiscardChangesResult
  >(
    (api, input) => api.worktrees.discardHunks(input),
    (data) => data.worktree,
    "Couldn't discard the change",
  );
}

export function useRefreshTree() {
  const { api } = useHostScope();
  return (scope: { projectId: string; worktreeId: string }) =>
    refreshChanges(api, scope);
}

export function useWorkingTreeWriteBack() {
  const registry = useRegistry();
  const { api, deviceId } = useHostScope();
  return (
    scope: { projectId: string; worktreeId: string },
    worktree: Worktree,
  ): void => {
    writeBackWorktree(registry, deviceId, worktree);
    refreshChanges(api, scope);
  };
}

export function useWorkingTreeMutation<
  Input extends { projectId: string; worktreeId: string },
  Result,
>(
  call: (api: HostApi, input: Input) => Effect.Effect<Result, unknown>,
  worktreeOf: (result: Result) => Worktree,
  errorTitle: string,
) {
  const { api } = useHostScope();
  const writeBack = useWorkingTreeWriteBack();
  return useMutation<Result, Error, Input>({
    mutationFn: (input) => api.run(call(api, input)),
    onSuccess: (data, vars) => writeBack(vars, worktreeOf(data)),
    meta: { errorTitle },
  });
}

interface CommitInput extends CommitPicks {
  projectId: string;
  worktreeId: string;
  summary?: string;
  description?: string;
  amend?: boolean;
}

export function useCommitChanges() {
  const { api, deviceId } = useHostScope();
  const writeBack = useWorkingTreeWriteBack();
  return useMutation<CommitChangesResult, Error, CommitInput>({
    mutationFn: (input) => api.run(api.worktrees.commit(input)),
    onSuccess: (data, vars) => {
      // Cleared here in case the user left the page. Summary is absent on
      // amends that keep HEAD's message.
      if (vars.summary !== undefined) {
        setCommitDraft(
          {
            deviceId,
            projectId: vars.projectId,
            worktreeId: vars.worktreeId,
          },
          EMPTY_DRAFT,
        );
      }
      writeBack(vars, data.worktree);
    },
    // Refresh on error because git stages picks before hooks or identity checks
    // can fail.
    onError: (_err, vars) => refreshChanges(api, vars),
    // Composer renders full hook and git errors inline.
    meta: { silentError: true },
  });
}

interface DiscardInput {
  projectId: string;
  worktreeId: string;
  paths: string[];
}

export function useDiscardChanges() {
  return useWorkingTreeMutation<DiscardInput, DiscardChangesResult>(
    (api, input) => api.worktrees.discardChanges(input),
    (data) => data.worktree,
    "Couldn't discard changes",
  );
}

interface RestoreDiscardInput {
  projectId: string;
  worktreeId: string;
  snapshot: string;
}

export function useRestoreDiscard() {
  return useWorkingTreeMutation<RestoreDiscardInput, Worktree>(
    (api, input) => api.worktrees.restoreDiscard(input),
    (worktree) => worktree,
    "Couldn't restore the discarded changes",
  );
}

export function commitMessageQueryOptions(
  { api, keys }: Pick<HostScope, "api" | "keys">,
  projectId: string,
  worktreeId: string,
  hash: string,
) {
  return queryOptions<CommitMessage>({
    queryKey: keys.commitMessage(projectId, worktreeId, hash),
    queryFn: ({ signal }) =>
      api.run(api.worktrees.commitMessage({ projectId, worktreeId, hash }), {
        signal,
      }),
    staleTime: Infinity,
    meta: { errorTitle: "Couldn't read the last commit's message" },
  });
}

interface ResetSoftInput {
  projectId: string;
  worktreeId: string;
  target: string;
  expectHead?: string;
}

export function useResetSoft() {
  return useWorkingTreeMutation<ResetSoftInput, ResetSoftResult>(
    (api, input) => api.worktrees.resetSoft(input),
    (data) => data.worktree,
    "Couldn't undo the commit",
  );
}
