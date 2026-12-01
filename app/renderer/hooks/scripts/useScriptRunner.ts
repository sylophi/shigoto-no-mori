import { useEffect, useState } from "react";
import { useScopedDeviceLabel } from "@/hooks/remote/useHostScope";
import type { ScriptRunState } from "@shigomori/ui/lib/scriptRun.ts";
import { useDeviceRunningScripts } from "@/hooks/live/useLiveActivity";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useWorktreeSettingUp } from "@/hooks/worktrees/useWorktreeLifecycle";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { notifyError } from "@/lib/toast";
import { scriptKey, type ScriptKey, type ScriptSlot } from "@/store/scriptSlot";
import { EMPTY_STATE } from "./scriptRuns";
import {
  lifecycleScriptName,
  type Worktree,
} from "@shigomori/contracts/schemas";
import { useScriptRuns, useScriptRunState } from "./useScriptRuns";

export interface ScriptRunner {
  key: ScriptKey;
  // Includes a run this window does not hold (another window or device, or
  // before a reload), read from the host's list.
  state: ScriptRunState;
  busy: boolean;
  // On a peer a run waits for that device's command grant.
  canRun: boolean;
  disabledReason: string | undefined;
  start: () => Promise<void>;
  stop: () => Promise<boolean>;
  clear: () => void;
}

// Output is only followed (`follow`) where it is shown, so a button that only
// needs to know the run is up costs no stream.
export function useScriptRunner(
  worktree: Pick<Worktree, "projectId" | "id">,
  slot: ScriptSlot,
  { follow = false }: { follow?: boolean } = {},
): ScriptRunner {
  const { api, deviceId } = useHostScope();
  const store = useScriptRuns();
  const { canCommand: canRun } = useCommandAccess();
  const deviceLabel = useScopedDeviceLabel();
  const key = scriptKey(worktree.projectId, worktree.id, slot);
  const held = useScriptRunState(key);
  const runs = useDeviceRunningScripts(deviceId, api);
  useEffect(() => {
    if (runs) store.settle(runs);
  }, [runs, store]);
  const listed = runs?.find(
    (run) => scriptKey(run.projectId, run.worktreeId, run.slot) === key,
  );
  // A run this window holds wins: the list lags a start or restart here.
  const heldBusy = held.status === "starting" || held.status === "running";
  const elsewhere =
    listed !== undefined && listed.runId !== held.runId && !heldBusy
      ? listed
      : undefined;
  // An attach the device could not take is retried while the console stays on
  // the run.
  useEffect(() => {
    if (!follow || !canRun || !elsewhere) return;
    let timer: number | undefined;
    let done = false;
    const tryAttach = () =>
      void store.attach(elsewhere).then((attached) => {
        if (!attached && !done) timer = window.setTimeout(tryAttach, 2_000);
      });
    tryAttach();
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
  }, [follow, canRun, elsewhere, store]);

  // A stop of a run held elsewhere has no record here, so this one shows it
  // until the run leaves the list.
  const [stoppingRunId, setStoppingRunId] = useState<string | null>(null);
  const state: ScriptRunState = elsewhere
    ? {
        ...EMPTY_STATE,
        runId: elsewhere.runId,
        status: "running",
        interactive: elsewhere.interactive,
        startedAt: elsewhere.startedAt,
        cancelling: stoppingRunId === elsewhere.runId,
      }
    : held;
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

  const stop = async () => {
    if (!elsewhere) return store.cancel(key);
    setStoppingRunId(elsewhere.runId);
    try {
      const stopped = await store.stopRun(elsewhere);
      if (!stopped) setStoppingRunId(null);
      return stopped;
    } catch (error) {
      setStoppingRunId(null);
      notifyError("Couldn't stop the script", error);
      return false;
    }
  };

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
