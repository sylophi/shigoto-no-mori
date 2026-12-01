import { updaterContract } from "@shigomori/contracts/modules/updater";
import { useMutation } from "@tanstack/react-query";
import * as Atom from "effect/reactivity/Atom";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { isUpdating } from "@shigomori/contracts/schemas";
import { apiOf, commandAccessOf } from "@/lib/remote/devices";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import { usePeers } from "@/hooks/remote/useDevices";
import { useHasLocalHost } from "@/lib/localHost";
import {
  allUpdating,
  findOutdated,
  type KnownUpdates,
  type OutdatedDevice,
  restartIntoUpdate,
} from "@/lib/updates";
import { deviceStatusView } from "@shigomori/ui/lib/deviceStatus.ts";
import { hostStateAtom } from "@/lib/runtime/atoms";
import { useApi } from "@/lib/runtime/pageApi";
import { useView, useViews, viewsOf } from "@/lib/runtime/viewHooks";

const updaterStateAtom = Atom.family((deviceId: string) =>
  hostStateAtom(deviceId, (api) => ({
    read: api.updater.get(),
    push: api.pushes(updaterContract, "state"),
  })).pipe(Atom.setIdleTTL("1 minute")),
);

const updaterStatesAtom = viewsOf(updaterStateAtom);

const useUpdaterStates = (deviceIds: readonly string[]) =>
  useViews(updaterStatesAtom, deviceIds).map((state) => state.data);

export function useUpdater() {
  const { deviceId, api } = useHostScope();
  const view = useView(updaterStateAtom(deviceId));

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- the updater:state push is the single source of truth, and the updater state atom follows it
  const check = useMutation({
    mutationFn: () => api.run(api.updater.check()),
    meta: { errorTitle: "Couldn't check for updates" },
  });
  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- the updater:state push is the single source of truth, and the updater state atom follows it
  const install = useMutation({
    mutationFn: () => restartIntoUpdate(api),
    meta: { errorTitle: "Couldn't install the update" },
  });

  return {
    state: view.data ?? null,
    check,
    install,
    isError: view.error !== null,
    refetch: view.refetch,
  };
}

export function useInstallFailure(): string | null {
  const page = useApi();
  const { data } = useView(
    useHasLocalHost() ? updaterStateAtom(page.deviceId) : null,
  );
  return data?.kind === "error" && data.install === true ? data.message : null;
}

interface UpdateTarget {
  deviceId: string;
  label: string;
  api: HostApi;
  running: string;
}

function useUpdateTargets(): UpdateTarget[] {
  const page = useApi();
  const localDeviceId = page.deviceId;
  const hasLocalHost = useHasLocalHost();
  const reachable = usePeers().filter(
    (peer) => peer.hostsProjects && deviceStatusView(peer.status).reachable,
  );
  return [
    ...(hasLocalHost
      ? [
          {
            deviceId: localDeviceId,
            // Lowercase because it appears mid-sentence.
            label: "this device",
            api: page,
            running: __APP_VERSION__,
          },
        ]
      : []),
    ...reachable.flatMap((peer) =>
      commandAccessOf(peer).granted
        ? [
            {
              deviceId: peer.deviceId,
              label: peer.label,
              api: page.peerApi(peer.deviceId),
              running: peer.appVersion,
            },
          ]
        : [],
    ),
  ];
}

export function useUpdateDevice(deviceId: string) {
  const page = useApi();
  const state = useView(updaterStateAtom(deviceId)).data;
  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- the updater:state push is the single source of truth, and the updater state atom follows it
  const mutation = useMutation({
    mutationFn: () => restartIntoUpdate(apiOf(page, deviceId), "update"),
    meta: { errorTitle: "Couldn't update the device" },
  });
  return {
    update: () => mutation.mutate(),
    updating: mutation.isPending || isUpdating(state),
  };
}

export function useStagedUpdates(): Readonly<Record<string, string>> {
  const targets = useUpdateTargets();
  const states = useUpdaterStates(targets.map((target) => target.deviceId));
  const staged: Record<string, string> = {};
  targets.forEach((target, index) => {
    const state = states[index];
    if (state?.kind === "ready") staged[target.deviceId] = state.version;
  });
  return staged;
}

export function useOutdatedDevices(): KnownUpdates {
  const targets = useUpdateTargets();
  const states = useUpdaterStates(targets.map((target) => target.deviceId));
  return findOutdated(
    targets.map((target, index) => ({
      deviceId: target.deviceId,
      running: target.running,
      state: states[index],
    })),
  );
}

// Update peers before this device so a peer refusal is still reported before
// this window restarts.
export function useUpdateAll(
  outdated: Readonly<Record<string, OutdatedDevice>>,
) {
  const localDeviceId = useApi().deviceId;
  const targets = useUpdateTargets();

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- the updater:state push is the single source of truth, and the updater state atom follows it
  const mutation = useMutation({
    mutationFn: async () => {
      const chosen = targets.filter(
        (target) => outdated[target.deviceId]?.updating === false,
      );
      const local = chosen.find((target) => target.deviceId === localDeviceId);
      const refused = (
        await Promise.all(
          chosen
            .filter((target) => target !== local)
            .map((target) =>
              restartIntoUpdate(target.api, "update").then(
                () => [],
                (error: unknown) => [
                  `${target.label}: ${errorMessageOf(error).replace(/([^.!?])$/, "$1.")}`,
                ],
              ),
            ),
        )
      ).flat();
      if (refused.length > 0) {
        const reasons = refused.join(" ");
        throw new Error(
          local === undefined
            ? reasons
            : `${reasons} This device wasn't updated, so you can try again.`,
        );
      }
      if (local !== undefined) await restartIntoUpdate(local.api, "update");
    },
    meta: { errorTitle: "Couldn't update every device" },
  });
  return {
    update: () => mutation.mutate(),
    updating: mutation.isPending || allUpdating(outdated),
  };
}
