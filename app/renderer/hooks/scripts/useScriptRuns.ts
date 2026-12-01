import { useAtomValue } from "@effect/atom-react";
import { useEffect } from "react";
import type {
  ScriptActivityKind,
  ScriptRunState,
} from "@shigomori/ui/lib/scriptRun.ts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import type { RunningScript } from "@shigomori/contracts/schemas";
import { useDeviceRunningScripts } from "@/hooks/live/useLiveActivity";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import type { ScriptKey } from "@/store/scriptSlot";
import {
  activityOf,
  EMPTY_STATE,
  type ScriptRuns,
  scriptRunsAtom,
} from "./scriptRuns";

function useDeviceScriptRuns(deviceId: string): ScriptRuns {
  const result = useAtomValue(scriptRunsAtom(deviceId));
  if (AsyncResult.isSuccess(result)) return result.value;
  throw AsyncResult.isFailure(result)
    ? Cause.squash(result.cause)
    : new Error("a device's script runs answer when read");
}

export function useScriptRuns(): ScriptRuns {
  return useDeviceScriptRuns(useHostScope().deviceId);
}

export function useScriptRunState(key: ScriptKey): ScriptRunState {
  const runs = useScriptRuns();
  return useAtomValue(
    runs.state,
    (state) => state.states.get(key) ?? EMPTY_STATE,
  );
}

// Takes its device and api rather than reading the scope: the sidebar rows
// render outside any provider.
export function useWorktreeScriptActivity(
  worktreeId: string,
  deviceId: string,
  api: HostApi | undefined,
): ScriptActivityKind | null {
  const runs = useDeviceScriptRuns(deviceId);
  const held = useAtomValue(runs.state, (state) =>
    activityOf(state, worktreeId),
  );
  const listed = useDeviceRunningScripts(deviceId, api);
  useEffect(() => {
    if (listed) runs.settle(listed);
  }, [listed, runs]);
  if (held !== null && held !== "failed") return held;
  return listedActivity(listed ?? [], worktreeId) ?? held;
}

function listedActivity(
  runs: readonly RunningScript[],
  worktreeId: string,
): ScriptActivityKind | null {
  let kind: ScriptActivityKind | null = null;
  for (const { worktreeId: id, slot } of runs) {
    if (id !== worktreeId) continue;
    if (
      slot.kind === "teardown" ||
      (slot.kind === "portPool" && slot.phase === "release")
    ) {
      return "teardown";
    }
    if (slot.kind === "setup" || slot.kind === "portPool") kind = "setup";
    else if (kind === null) kind = "package";
  }
  return kind;
}
