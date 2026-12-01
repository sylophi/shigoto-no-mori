import { scriptsContract } from "@shigomori/contracts/modules/scripts";
import * as Atom from "effect/reactivity/Atom";
import type {
  MirrorDaemonStatus,
  MirrorListResult,
  MirrorServing,
  MirrorSession,
} from "@shigomori/contracts/modules/mirror";
import type { RunningScript, Terminal } from "@shigomori/contracts/schemas";
import type { HostApi } from "@/hooks/remote/useHostScope";
import { useEveryHostMirrors } from "@/hooks/remote/useMirrors";
import { usePortForwardCount } from "@/hooks/remote/usePortForwards";
import { useDeviceCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useHostDevices } from "@/hooks/remote/useDevices";
import { commandAccessOf, liveApi } from "@/lib/remote/devices";
import { terminalsAtom } from "@/hooks/terminals/useTerminals";
import { hostViewAtom } from "@/lib/runtime/atoms";
import { useApi } from "@/lib/runtime/pageApi";
import { useView, useViews, viewsOf } from "@/lib/runtime/viewHooks";

export type HostScripts = {
  deviceId: string;
  runs: readonly RunningScript[];
  loading: boolean;
};

const runningScriptsAtom = Atom.family((deviceId: string) =>
  hostViewAtom({
    deviceId,
    view: (api) => api.view(scriptsContract, "watch", undefined),
  }),
);

// A peer that refuses commands from here lists none, settled, rather than
// a view the refusal keeps asking.
export function useDeviceRunningScripts(
  deviceId: string,
  api: HostApi | undefined,
): readonly RunningScript[] | undefined {
  const access = useDeviceCommandAccess(deviceId);
  const reads = api !== undefined && access.canCommand;
  return useView(reads ? runningScriptsAtom(deviceId) : null).data?.runs;
}

const hostsScriptsAtom = viewsOf((deviceId) => runningScriptsAtom(deviceId));
const hostsTerminalsAtom = viewsOf((deviceId) => terminalsAtom(deviceId));

// A peer out of reach lists none: its last list could name a dev server that
// has since stopped.
function useCommandedHosts() {
  const page = useApi();
  return useHostDevices().map((device) => ({
    deviceId: device.deviceId,
    reads:
      liveApi(page, device) !== undefined && commandAccessOf(device).canCommand,
  }));
}

export function useRunningScripts(): HostScripts[] {
  const hosts = useCommandedHosts();
  const views = useViews(
    hostsScriptsAtom,
    hosts.map(({ deviceId, reads }) => (reads ? deviceId : null)),
  );
  return hosts.map(({ deviceId, reads }, index) => ({
    deviceId,
    runs: reads ? (views[index]?.data?.runs ?? NO_RUNS) : NO_RUNS,
    loading: reads && views[index]?.isPending === true,
  }));
}

const NO_RUNS: RunningScript[] = [];

export type HostTerminals = {
  deviceId: string;
  terminals: readonly Terminal[];
  loading: boolean;
};

export function useOpenTerminals(): HostTerminals[] {
  const hosts = useCommandedHosts();
  const views = useViews(
    hostsTerminalsAtom,
    hosts.map(({ deviceId, reads }) => (reads ? deviceId : null)),
  );
  return hosts.map(({ deviceId, reads }, index) => ({
    deviceId,
    terminals: reads
      ? (views[index]?.data?.terminals ?? NO_TERMINALS)
      : NO_TERMINALS,
    loading: reads && views[index]?.isPending === true,
  }));
}

const NO_TERMINALS: Terminal[] = [];

// A stream another device serves stands in for a session whose runner's list
// is not in hand (that device asleep, or an older app).
export type LiveMirror =
  | {
      kind: "session";
      runnerDeviceId: string;
      runnerApi: HostApi | undefined;
      engine: MirrorDaemonStatus;
      engineFailure: string | undefined;
      session: MirrorSession;
    }
  | { kind: "served"; copyDeviceId: string; stream: MirrorServing };

function liveMirrorsOf(
  lists: readonly {
    deviceId: string;
    api: HostApi | undefined;
    data: MirrorListResult | undefined;
  }[],
): LiveMirror[] {
  const mirrors: LiveMirror[] = [];
  for (const { deviceId, api, data } of lists) {
    for (const session of data?.sessions ?? []) {
      mirrors.push({
        kind: "session",
        runnerDeviceId: deviceId,
        runnerApi: api,
        engine: data?.daemon ?? "running",
        engineFailure: data?.daemonFailure,
        session,
      });
    }
  }
  for (const { deviceId, data } of lists) {
    for (const stream of data?.serving ?? []) {
      const listed = mirrors.some(
        (mirror) =>
          mirror.kind === "session" &&
          mirror.runnerDeviceId === stream.peerDeviceId &&
          mirror.session.deviceId === deviceId &&
          mirror.session.worktreeId === stream.worktreeId,
      );
      if (!listed) {
        mirrors.push({ kind: "served", copyDeviceId: deviceId, stream });
      }
    }
  }
  return mirrors;
}

export function useLiveMirrors(): LiveMirror[] {
  return liveMirrorsOf(useEveryHostMirrors());
}

export function useLiveCounts() {
  const scripts = useRunningScripts().reduce(
    (sum, host) => sum + host.runs.length,
    0,
  );
  const terminals = useOpenTerminals().flatMap((host) => host.terminals);
  return {
    scripts,
    terminals: terminals.length,
    terminalsBusy: terminals.some((terminal) => terminal.busy),
    forwards: usePortForwardCount(),
    mirrors: useLiveMirrors().length,
  };
}
