import { useAtomValue } from "@effect/atom-react";
import { useEffect } from "react";
import type { RunningScripts } from "@shigomori/contracts/schemas";
import type {
  ScriptActivityKind,
  ScriptRunState,
} from "@shigomori/ui/lib/scriptRun.ts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import { useDeviceCommandAccess } from "@/hooks/remote/useCommandAccess";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import { useView } from "@/lib/runtime/viewHooks";
import type { ScriptKey } from "@/store/scriptSlot";
import {
  activityOf,
  runStateOf,
  type ScriptRuns,
  scriptRunsAtom,
  scriptsListAtom,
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

// A peer that refuses commands from here lists none, settled, rather than
// a view the refusal keeps asking.
function useListedRuns(
  deviceId: string,
  api: HostApi | undefined,
): RunningScripts | undefined {
  const access = useDeviceCommandAccess(deviceId);
  const reads = api !== undefined && access.canCommand;
  const list = useView(reads ? scriptsListAtom(deviceId) : null).data;
  const runs = useDeviceScriptRuns(deviceId);
  useEffect(() => {
    if (list) runs.saw(list);
  }, [list, runs]);
  return list;
}

export function useScriptRunState(key: ScriptKey): ScriptRunState {
  const { deviceId, api } = useHostScope();
  const list = useListedRuns(deviceId, api);
  const state = useAtomValue(useDeviceScriptRuns(deviceId).state);
  return runStateOf(list, state, key);
}

// Takes its device and api rather than reading the scope: the sidebar rows
// render outside any provider.
export function useWorktreeScriptActivity(
  worktreeId: string,
  deviceId: string,
  api: HostApi | undefined,
): ScriptActivityKind | null {
  const list = useListedRuns(deviceId, api);
  return useAtomValue(useDeviceScriptRuns(deviceId).state, (state) =>
    activityOf(list, state, worktreeId),
  );
}
