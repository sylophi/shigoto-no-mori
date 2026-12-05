import type { ScriptRunState } from "@shigomori/ui/lib/scriptRun.ts";
import type {
  WorktreeFooterActions,
  WorktreeFooterState,
} from "@shigomori/ui/views/worktreeDetail/WorktreeDetailFooterView.tsx";
import type { Worktree } from "@shigomori/contracts/schemas";
import { CONFIRM_QUICK_MS, useConfirmTwice } from "@/hooks/ui/useConfirmTwice";
import {
  useScriptRuns,
  useScriptRunState,
} from "@/hooks/scripts/useScriptRuns";
import { useWorktreeDelete } from "@/hooks/worktrees/useWorktreeDelete";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { scriptKey, type ScriptSlot } from "@/store/scriptSlot";

const live = (state: ScriptRunState) =>
  state.status === "running" || state.status === "starting";

export function useWorktreeDeletionFooter(worktree: Worktree): {
  state: WorktreeFooterState;
  actions: WorktreeFooterActions;
  limboLabel: string | null;
} {
  const { toScript } = useWorktreeNav();
  const scriptRuns = useScriptRuns();
  const {
    deleteMutation,
    stall,
    runDelete,
    deleteBlockedReason,
    retryCleanup,
    skipCleanup,
    dismiss,
  } = useWorktreeDelete(worktree);
  const { armed: confirmDelete, trigger: confirmDeleteTrigger } =
    useConfirmTwice(CONFIRM_QUICK_MS);

  const teardownKey = scriptKey(worktree.projectId, worktree.id, {
    kind: "teardown",
  });
  const releaseKey = scriptKey(worktree.projectId, worktree.id, {
    kind: "portPool",
    phase: "release",
  });
  const teardownState = useScriptRunState(teardownKey);
  const releaseState = useScriptRunState(releaseKey);

  const cleanupRunning = live(teardownState) || live(releaseState);
  // Whoever removes it (a mirror stop, a peer's transplant) puts the page
  // into limbo, instead of standing until the row vanishes.
  const busy = deleteMutation.isPending || worktree.busy?.kind === "remove";
  const cleanupCancelling = teardownState.cancelling || releaseState.cancelling;

  const openCleanupConsole = () => {
    let slot: ScriptSlot;
    if (stall?.kind === "cleanupFailed") {
      slot =
        stall.error.phase === "teardown"
          ? { kind: "teardown" }
          : { kind: "portPool", phase: "release" };
    } else if (releaseState.runId) {
      slot = { kind: "portPool", phase: "release" };
    } else if (teardownState.runId) {
      slot = { kind: "teardown" };
    } else {
      return;
    }
    toScript(worktree.projectId, worktree.id, slot);
  };

  const state: WorktreeFooterState =
    stall?.kind === "cleanupFailed"
      ? { kind: "cleanupError", error: stall.error }
      : stall?.kind === "refused"
        ? { kind: "needsForce", errorMessage: stall.message, busy }
        : cleanupRunning
          ? { kind: "cleanupRunning", cancelling: cleanupCancelling }
          : {
              kind: "normal",
              confirmDelete,
              busy,
              deleteBlockedReason,
            };

  const actions: WorktreeFooterActions = {
    onCancelCleanupError: dismiss,
    onOpenCleanupConsole: openCleanupConsole,
    onRetryCleanup: retryCleanup,
    onSkipCleanup: skipCleanup,
    onCancelForce: dismiss,
    onForceDelete: () => runDelete({ force: true }),
    onCancelCleanup: () => {
      for (const { runId } of [teardownState, releaseState]) {
        if (runId !== null) void scriptRuns.cancel(runId);
      }
    },
    onDelete: () => confirmDeleteTrigger(() => runDelete()),
  };

  return {
    state,
    actions,
    limboLabel:
      cleanupRunning || busy ? limboLabel(teardownState, releaseState) : null,
  };
}

function limboLabel(
  teardownState: ScriptRunState,
  releaseState: ScriptRunState,
): string {
  if (live(releaseState)) {
    return releaseState.cancelling
      ? "Stopping port-pool release…"
      : "Releasing ports…";
  }
  if (live(teardownState)) {
    return teardownState.cancelling ? "Stopping teardown…" : "Tearing down…";
  }
  return "Deleting worktree…";
}
