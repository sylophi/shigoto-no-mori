import { globalConfigContract } from "@shigomori/contracts/modules/globalConfig";
import { DEVICE_SETTINGS_DEFAULTS } from "@shigomori/contracts/schemas";
import type { QueryClient } from "@tanstack/react-query";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { refreshQueries } from "@/lib/askAgain";
import { hostKey } from "@/lib/queryKeys";
import { hostViewAtom } from "@/lib/runtime/atoms";
import { useApi } from "@/lib/runtime/pageApi";
import { useView, useViewErrorToast } from "@/lib/runtime/viewHooks";

const globalConfigAtom = Atom.family((deviceId: string) =>
  hostViewAtom({
    deviceId,
    view: (api) => api.view(globalConfigContract, "watch", undefined),
  }),
);

// A hostless client has no local device config, so the local scope reads
// none there. A peer's failure is said inline by its settings pane.
export function useGlobalConfig() {
  const { deviceId, hasHost } = useHostScope();
  const state = useView(hasHost ? globalConfigAtom(deviceId) : null);
  useViewErrorToast(
    deviceId === useApi().deviceId ? state : { error: null },
    "Couldn't load settings",
  );
  return state;
}

// Pinned to THIS machine whatever the scope, for preferences that belong to
// the viewing device.
export function useLocalGlobalConfig() {
  const api = useApi();
  return useView(api.isElectron ? globalConfigAtom(api.deviceId) : null);
}

// The requests a device switch decides are asked again when it moves. Each
// switch shares its module's name.
const SWITCHES = ["githubCli", "portPool"] as const;

export function followDeviceSettings(
  registry: AtomRegistry.AtomRegistry,
  queryClient: QueryClient,
  deviceId: string,
): () => void {
  const last = new Map<string, boolean>();
  return registry.subscribe(
    globalConfigAtom(deviceId),
    (result) => {
      if (!AsyncResult.isSuccess(result)) return;
      for (const name of SWITCHES) {
        const on = result.value[name] ?? DEVICE_SETTINGS_DEFAULTS[name];
        if (last.has(name) && on !== last.get(name)) {
          refreshQueries(queryClient, { queryKey: hostKey(deviceId, name) });
        }
        last.set(name, on);
      }
    },
    { immediate: true },
  );
}
