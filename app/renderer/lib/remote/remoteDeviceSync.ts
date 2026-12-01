import { departed } from "@shigomori/contracts/schemas/config";
import { fetchAgain } from "@/lib/askAgain";
import { throughCancel } from "@/lib/queryClientOptions";
import { hashKey, type QueryClient } from "@tanstack/react-query";
import { accountContract } from "@shigomori/contracts/modules/account";
import {
  credentialRevoked,
  hubContract,
  type HubStatus,
} from "@shigomori/contracts/modules/hub";
import type { DeviceInfo } from "@shigomori/contracts/hubProtocol";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { accountDevicesQueryOptions } from "@/hooks/account/useAccount";
import { heard } from "@/lib/runtime/atoms";
import type { RendererApi } from "@/lib/runtime/pageApi";
import {
  hostKeyDeviceId,
  invalidateDeviceSession,
  queryKeys,
  removeDeviceCache,
} from "@/lib/queryKeys";
import type { HostApi } from "@/lib/runtime/Api";
import {
  type RemoteDevice,
  remoteDevicesAtom,
  setRemoteDevices,
} from "./devices";
import type { RemoteDeviceStatus } from "@shigomori/ui/lib/deviceStatus.ts";

export const hubStatusAtom = Atom.keepAlive(Atom.make<HubStatus | null>(null));

const deviceListHash = hashKey(queryKeys.accountDevices());

export type PeerFollower = {
  readonly sessionLanded: (deviceId: string) => void;
  readonly accountLeft: () => void;
};

type Pass = { readonly status?: HubStatus; readonly hubDriven: boolean };

// Falls back to had when absent from the snapshot so an active entry does not
// revert to unknown.
function accessOf(
  status: HubStatus,
  deviceId: string,
  had?: boolean,
): boolean | undefined {
  const connected = status.peerAppVersions[deviceId] !== undefined;
  if (connected && status.peerSharesData[deviceId] === false) return false;
  return status.peerAcceptsCommands[deviceId] ?? had;
}

export function startRemoteDeviceSync({
  api,
  queryClient,
  registry,
  watchPeer,
  followers,
  signal,
}: {
  api: RendererApi;
  queryClient: QueryClient;
  registry: AtomRegistry.AtomRegistry;
  // Injected to keep this module below the hooks watchPeer writes through.
  watchPeer: (deviceId: string, peer: HostApi) => () => void;
  followers: readonly PeerFollower[];
  signal: AbortSignal;
}): void {
  let lastSocketPhase = "";

  // Tracked to detect departures because the hub does not push device removals.
  let lastRoster: ReadonlySet<string> = new Set();

  // Diffed per snapshot, not in coalesced reconcile, so a drop-and-redial
  // inside one pass still triggers a cache sweep.
  let liveSessions: ReadonlySet<string> = new Set();

  let lastSharing: Readonly<Record<string, boolean>> = {};

  let heardCount = 0;

  const watched = new Map<string, () => void>();

  const followPeer = (deviceId: string): void => {
    if (!watched.has(deviceId)) {
      watched.set(deviceId, watchPeer(deviceId, api.peerApi(deviceId)));
    }
  };

  // Overlays the latest hubStatusAtom so a slower reconcile pass never
  // overwrites newer command access.
  const applyNewestAccess = (devices: readonly RemoteDevice[]): void => {
    const newest = registry.get(hubStatusAtom);
    setRemoteDevices(
      registry,
      newest === null
        ? devices
        : devices.map((device) =>
            Object.assign({}, device, {
              acceptsCommands: accessOf(
                newest,
                device.deviceId,
                device.acceptsCommands,
              ),
            }),
          ),
    );
  };

  const askListAgain = (): void => {
    // Uses fetchAgain on the query directly because refetchQueries skips
    // inactive queries that never landed.
    const query = queryClient
      .getQueryCache()
      .find({ queryKey: queryKeys.accountDevices(), exact: true });
    if (query !== undefined) fetchAgain(queryClient, query, false);
  };

  const cachedList = () =>
    queryClient.getQueryData<readonly DeviceInfo[]>(queryKeys.accountDevices());

  const fetchDeviceList = () =>
    throughCancel(() =>
      queryClient.fetchQuery({
        ...accountDevicesQueryOptions(api),
        staleTime: Infinity,
      }),
    );

  const noteSessions = (status: HubStatus): void => {
    const now = new Set(
      Object.keys(status.peerAppVersions).filter(
        (deviceId) => status.peerSharesData[deviceId] !== false,
      ),
    );
    for (const [deviceId, shares] of Object.entries(status.peerSharesData)) {
      if (!shares && lastSharing[deviceId] !== false) {
        removeDeviceCache(queryClient, deviceId);
      }
    }
    for (const deviceId of now) {
      if (liveSessions.has(deviceId)) continue;
      invalidateDeviceSession(queryClient, deviceId);
      for (const follower of followers) follower.sessionLanded(deviceId);
      followPeer(deviceId);
    }
    liveSessions = now;
    lastSharing = status.peerSharesData;
  };

  const hearStatus = (status: HubStatus): void => {
    heardCount += 1;
    noteSessions(status);
    registry.set(hubStatusAtom, status);
    applyNewestAccess(registry.get(remoteDevicesAtom));
  };

  const readStatus = Effect.suspend(() => {
    const before = heardCount;
    return Effect.tap(api.hub.status(), (status) =>
      heard("hub status", () => {
        if (heardCount === before) hearStatus(status);
      }),
    );
  });

  const leaveAccount = (): void => {
    setRemoteDevices(registry, []);
    for (const unwatch of watched.values()) unwatch();
    watched.clear();
    liveSessions = new Set();
    lastSharing = {};
    queryClient.removeQueries({
      queryKey: queryKeys.accountDevices(),
      exact: true,
    });
    queryClient.removeQueries({
      predicate: (query) => {
        const deviceId = hostKeyDeviceId(query.queryKey);
        return deviceId !== undefined && deviceId !== api.deviceId;
      },
    });
    for (const follower of followers) follower.accountLeft();
  };

  const buildEntry = (
    info: DeviceInfo,
    current: HubStatus,
    online: ReadonlySet<string>,
  ): RemoteDevice => {
    const version = current.peerAppVersions[info.deviceId];
    const coreOutdated = current.peerCoreOutdated[info.deviceId];
    let status: RemoteDeviceStatus;
    if (
      version !== undefined &&
      current.peerSharesData[info.deviceId] === false
    ) {
      status = { phase: "notSharing" };
    } else if (version !== undefined) {
      // Direct session outlives hub blips, so check it before socket phase.
      status = { phase: "connected", ...current.peerOutdated[info.deviceId] };
      followPeer(info.deviceId);
    } else if (current.socket.phase === "blocked") {
      // A blocked socket is local to this device, so peers report stopped.
      status = { phase: "stopped" };
    } else if (current.socket.phase !== "connected") {
      status = current.socket;
    } else if (!online.has(info.deviceId)) {
      status = { phase: "stopped" };
    } else if (coreOutdated !== undefined) {
      status = { phase: "outdated", outdated: coreOutdated };
    } else {
      status = { phase: "online" };
      followPeer(info.deviceId);
    }
    return {
      deviceId: info.deviceId,
      label: info.name,
      platform: info.platform,
      icon: info.icon,
      status,
      appVersion: version ?? "",
      acceptsCommands: accessOf(current, info.deviceId),
    };
  };

  const reconcileNow = Effect.fnUntraced(function* ({
    status,
    hubDriven,
  }: Pass) {
    const current = status ?? (yield* readStatus);
    const phase = current.socket.phase;
    const localDeviceId = api.deviceId;
    const online = new Set(current.onlineDeviceIds);
    const reconnected =
      phase === "connected" && lastSocketPhase !== "connected";
    lastSocketPhase = phase;
    // Clear immediately rather than relying on refetch, which falls back to the
    // cached list on error.
    if (
      current.socket.phase === "stopped" ||
      credentialRevoked(current.socket)
    ) {
      setRemoteDevices(registry, []);
      lastRoster = new Set();
      return;
    }
    if (reconnected) askListAgain();
    const entries = (infos: readonly DeviceInfo[]) =>
      infos
        .filter((info) => info.deviceId !== localDeviceId)
        .map((info) => buildEntry(info, current, online));
    const kept = api.account
      .lastListedDevices()
      .pipe(Effect.orElseSucceed((): readonly DeviceInfo[] => []));
    // Paint last-known devices immediately so offline retries do not block the
    // UI.
    if (cachedList() === undefined) applyNewestAccess(entries(yield* kept));
    const list = yield* Effect.tryPromise(fetchDeviceList).pipe(
      Effect.catch(() => {
        const cached = cachedList();
        return cached === undefined ? kept : Effect.succeed(cached);
      }),
    );
    const knownIds = new Set(list.map((info) => info.deviceId));
    // Hub pushes no enroll or removal events. Gate on hubDriven so a roster
    // ghost re-asks once per hub event, not in a loop.
    let someoneLeft = false;
    if (phase === "connected") {
      for (const id of lastRoster) if (!online.has(id)) someoneLeft = true;
      lastRoster = online;
    }
    const hasUnknownOnline = [...online].some(
      (id) => id !== localDeviceId && !knownIds.has(id),
    );
    if ((hasUnknownOnline || someoneLeft) && hubDriven) askListAgain();
    applyNewestAccess(entries(list));
  });

  // Undefined until initial status lands. Null means signed out.
  let syncedAccountId: string | null | undefined;

  const accountChanged = (accountId: string | null): void => {
    const leaving =
      syncedAccountId === undefined
        ? accountId === null
        : departed({ before: syncedAccountId, after: accountId });
    syncedAccountId = accountId;
    if (leaving) leaveAccount();
    askListAgain();
  };

  void api
    .run(
      Effect.gen(function* () {
        const passes = yield* Queue.sliding<Pass>(1);
        const reconcile = (pass: Pass) => Queue.offerUnsafe(passes, pass);
        // Hub does not push renames or removals, so reconcile on every
        // device-list query success.
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            queryClient.getQueryCache().subscribe((event) => {
              if (event.type !== "updated") return;
              if (event.action.type !== "success") return;
              if (event.query.queryHash !== deviceListHash) return;
              reconcile({ hubDriven: false });
            }),
          ),
          (unsubscribe) => Effect.sync(unsubscribe),
        );
        reconcile({ hubDriven: false });
        const runPasses = Queue.take(passes).pipe(
          Effect.flatMap((pass) => Effect.exit(reconcileNow(pass))),
          Effect.forever,
        );
        const followHubStatus = Stream.runForEach(
          api.pushes(hubContract, "statusChanged"),
          (status) =>
            heard("hub status", () => {
              hearStatus(status);
              reconcile({ status, hubDriven: true });
            }),
        );
        const followAccount = Stream.runForEach(
          api.pushes(accountContract, "changed"),
          ({ accountId }) =>
            heard("account change", () => accountChanged(accountId)),
        );
        const seedAccountId = api.account.status().pipe(
          Effect.tap((status) =>
            Effect.sync(() => {
              if (syncedAccountId === undefined) {
                syncedAccountId = status.signedIn ? status.accountId : null;
              }
            }),
          ),
          Effect.ignore,
        );
        yield* Effect.all(
          [runPasses, followHubStatus, followAccount, seedAccountId],
          { concurrency: "unbounded", discard: true },
        );
      }).pipe(Effect.scoped),
      { signal },
    )
    .catch(() => undefined);
}
