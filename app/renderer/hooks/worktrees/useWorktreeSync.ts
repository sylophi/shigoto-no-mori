import { isCancelledError, useMutationState } from "@tanstack/react-query";
import type { MergeBranchResult, Worktree } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { type Abortable, useAbortableMutation } from "@/lib/cancellable";
import { notifyError } from "@/lib/toast";
import { isSyncConflictsError } from "@shigomori/contracts/errors";
import { useWorkingTreeWriteBack } from "./useWorktreeChanges";
import type { SyncMove } from "@shigomori/ui/lib/syncState.ts";

interface SyncWorktreeInput {
  projectId: string;
  worktreeId: string;
}

type WorktreeMove =
  | "push"
  | "pull"
  | "pushForce"
  | "overwrite"
  | "publish"
  | "pullAndPush"
  | "syncWithPrimary";
type MergeMove = "mergeUpstream" | "mergePrimary";
export type RunningSync = WorktreeMove | MergeMove;

// Keyed by move so every surface sees a running sync whichever one started
// it.
const syncKey = (deviceId: string, move?: RunningSync) =>
  move === undefined
    ? ["sync-worktree", deviceId]
    : ["sync-worktree", deviceId, move];

// Only this window's. `cancel` ends their git, past any merge or rebase
// already started.
export function useRunningSyncs(worktree: Worktree): {
  running: RunningSync[];
  cancel: () => void;
} {
  const { deviceId } = useHostScope();
  const syncs = useMutationState({
    filters: {
      mutationKey: syncKey(deviceId),
      status: "pending",
      predicate: (mutation) =>
        (mutation.state.variables as SyncWorktreeInput | undefined)
          ?.worktreeId === worktree.id,
    },
    select: (mutation) => ({
      move: mutation.options.mutationKey?.[2] as RunningSync,
      abort: (mutation.state.variables as Abortable<SyncWorktreeInput>).abort,
    }),
  });
  return {
    running: syncs.map((sync) => sync.move),
    cancel: () => {
      for (const sync of syncs) sync.abort.abort();
    },
  };
}

function useSyncMutation(
  move: WorktreeMove,
  errorTitle: string,
  // Here on the hook so a failure is said even once the caller has unmounted.
  onError?: (err: Error) => void,
) {
  const { api, deviceId } = useHostScope();
  const writeBack = useWorkingTreeWriteBack();
  return useAbortableMutation<Worktree, SyncWorktreeInput>({
    mutationKey: syncKey(deviceId, move),
    mutationFn: (input, signal) =>
      api.run(api.worktrees[move](input), { signal }),
    // Pull, overwrite and sync rewrite the working tree, so an open changes
    // page must re-read.
    // PR queries refresh off the refs-changed broadcast a push triggers.
    onSuccess: (data, vars) => writeBack(vars, data),
    onError,
    meta: onError ? { silentError: true } : { errorTitle },
  });
}

export const usePushForceWorktree = () =>
  useSyncMutation("pushForce", "Couldn't force-push");
export const useOverwriteWorktree = () =>
  useSyncMutation("overwrite", "Couldn't overwrite from upstream");
// A conflict is the pill's to say.
export const useSyncWithPrimaryWorktree = () =>
  useSyncMutation("syncWithPrimary", "Couldn't sync from primary", (err) => {
    if (!isSyncConflictsError(err) && !isCancelledError(err)) {
      notifyError("Couldn't sync from primary", err);
    }
  });
function useMergeKeepingConflicts(move: MergeMove, errorTitle: string) {
  const { api, deviceId } = useHostScope();
  const writeBack = useWorkingTreeWriteBack();
  return useAbortableMutation<MergeBranchResult, SyncWorktreeInput>({
    mutationKey: syncKey(deviceId, move),
    mutationFn: (input, signal) =>
      api.run(api.worktrees[move](input), { signal }),
    onSuccess: (data, vars) => writeBack(vars, data.worktree),
    meta: { errorTitle },
  });
}

export const useMergeUpstreamWorktree = () =>
  useMergeKeepingConflicts("mergeUpstream", "Couldn't merge");
export const useMergePrimaryWorktree = () =>
  useMergeKeepingConflicts("mergePrimary", "Couldn't merge from primary");

export function useSyncMoveMutations(): Record<
  SyncMove["key"],
  ReturnType<typeof useSyncMutation>
> {
  return {
    push: useSyncMutation("push", "Couldn't push"),
    pull: useSyncMutation("pull", "Couldn't pull"),
    publish: useSyncMutation("publish", "Couldn't publish branch"),
    pullAndPush: useSyncMutation("pullAndPush", "Couldn't pull and push"),
  };
}
