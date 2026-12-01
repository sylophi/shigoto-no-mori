import { globalConfigContract } from "@shigomori/contracts/modules/globalConfig";
import { DEVICE_SETTINGS_DEFAULTS } from "@shigomori/contracts/schemas";
import type { QueryClient } from "@tanstack/react-query";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { refreshQueries } from "@/lib/askAgain";
import { queryKeysFor } from "@/lib/queryKeys";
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

// The push watch's externalChange leaves gh's keys out for their cost, so
// gh's answers are read again here when the `githubCli` switch moves.
export function followDeviceSettings(
  registry: AtomRegistry.AtomRegistry,
  queryClient: QueryClient,
  deviceId: string,
): () => void {
  const keys = queryKeysFor(deviceId);
  let last: boolean | undefined;
  return registry.subscribe(
    globalConfigAtom(deviceId),
    (result) => {
      if (!AsyncResult.isSuccess(result)) return;
      const on = result.value.githubCli ?? DEVICE_SETTINGS_DEFAULTS.githubCli;
      if (last !== undefined && on !== last) {
        refreshQueries(queryClient, { queryKey: keys.githubCliAll() });
      }
      last = on;
    },
    { immediate: true },
  );
}
