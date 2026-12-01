import { useScopedDeviceLabel } from "@/hooks/remote/useHostScope";
import type { ScriptRunState } from "@shigomori/ui/lib/scriptRun.ts";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useWorktreeSettingUp } from "@/hooks/worktrees/useWorktreeLifecycle";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { scriptKey, type ScriptKey, type ScriptSlot } from "@/store/scriptSlot";
import {
  lifecycleScriptName,
  type Worktree,
} from "@shigomori/contracts/schemas";
import { useScriptRuns, useScriptRunState } from "./useScriptRuns";

export interface ScriptRunner {
  key: ScriptKey;
  // The slot's run on its device, whoever started it.
  state: ScriptRunState;
  busy: boolean;
  // On a peer a run waits for that device's command grant.
  canRun: boolean;
  disabledReason: string | undefined;
  start: () => Promise<void>;
  stop: () => Promise<boolean>;
  clear: () => void;
}

export function useScriptRunner(
  worktree: Pick<Worktree, "projectId" | "id">,
  slot: ScriptSlot,
): ScriptRunner {
  const { api } = useHostScope();
  const store = useScriptRuns();
  const { canCommand: canRun } = useCommandAccess();
  const deviceLabel = useScopedDeviceLabel();
  const key = scriptKey(worktree.projectId, worktree.id, slot);
  const state = useScriptRunState(key);
  const busy = state.status === "starting" || state.status === "running";
  const settingUp = useWorktreeSettingUp(worktree);
  const disabledReason = !canRun
    ? peerReadOnlyNote(deviceLabel)
    : settingUp && !busy
      ? "Can't run scripts while the worktree is being set up"
      : undefined;

  const start = () => {
    if (disabledReason !== undefined) return Promise.resolve();
    return store
      .run({
        key,
        worktreeId: worktree.id,
        slot,
        runner: () => {
          if (slot.kind === "package") {
            return api.run(
              api.packageScripts.run({
                projectId: worktree.projectId,
                worktreeId: worktree.id,
                scriptName: slot.name,
              }),
            );
          }
          return api.run(
            api.scripts.run({
              projectId: worktree.projectId,
              worktreeId: worktree.id,
              script: lifecycleScriptName(slot),
            }),
          );
        },
      })
      .catch(() => {
        // Failure surfaces on state.status === "errored".
      });
  };

  const stop = () =>
    state.status === "running" && state.runId !== null
      ? store.cancel(state.runId)
      : Promise.resolve(false);

  const clear = () => store.clear(key);

  return {
    key,
    state,
    busy,
    canRun,
    disabledReason,
    start,
    stop,
    clear,
  };
}
