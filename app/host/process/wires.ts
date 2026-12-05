import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SharedSettings from "@shigomori/engine/SharedSettings";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import * as Terrier from "@shigomori/engine/Terrier";
import * as HostPushes from "@host/lib/HostPushes";
import { join } from "node:path";
import { LOOPBACK_FILE } from "@shigomori/contracts/link";
import type { AccountState } from "@colibrii/sdk";
import { accountContract } from "@shigomori/contracts/modules/account";
import { hubContract } from "@shigomori/contracts/modules/hub";
import { accountIdOf } from "@shared/account/handlers";
import * as DirectPlane from "@shared/hub/directPlane";
import type { HubHandlers } from "@shared/hub/bridgeHandlers";
import { notStarted } from "@shared/hub/inertDevice";
import { LayerDownError, layerLatch } from "@shared/layerLatch";
import * as DeviceId from "@host/lib/config/DeviceId";
import { dataDir } from "@shared/paths";
import * as PeerReach from "@host/ipc/PeerReach";
import * as PeerDevice from "@host/lib/PeerDevice";
import * as SharedSettingsStore from "@host/lib/sharedSettings/store";
import * as Shell from "@host/lib/Shell";
import * as Loopback from "@host/socket/Loopback";
import * as DeviceLink from "@host/socket/DeviceLink";
import {
  acceptsPeerCommands,
  noteDeviceAccount,
  serviceConfig,
} from "./account";
import { hostFacts } from "./facts";

export const deviceLinkLayer = DeviceLink.layer({
  isCommandGranted: acceptsPeerCommands,
});

export const peerDeviceLayer = Layer.unwrap(
  Effect.sync(() => PeerDevice.layer(serviceConfig())),
);

export const loopbackLayer = Layer.unwrap(
  Effect.map(DeviceId.current, (deviceId) =>
    Loopback.layer({
      deviceId,
      appVersion: hostFacts().appVersion,
      file: () => join(dataDir(), LOOPBACK_FILE),
      allowedOrigin: hostFacts().rendererOrigin,
    }),
  ),
);

export const peerAdmissions = Effect.runSync(PeerReach.makeAdmissions);

export const hubHandlers = () => {
  const up = plane.now();
  if (up === undefined) {
    throw new LayerDownError({ name: "The device hub", reason: "is not up" });
  }
  return up;
};

const plane = layerLatch<HubHandlers>("The device hub");
export const remotePlanesLayer = Layer.effectDiscard(
  plane.provide(
    Effect.gen(function* () {
      const pushes = yield* HostPushes.HostPushes;
      const device = yield* PeerDevice.PeerDevice;
      const settings = yield* SharedSettings.SharedSettings;
      return yield* DirectPlane.make({
        device,
        tunnel: device.tunnel,
        localDeviceId: yield* DeviceId.current,
        localAppVersion: hostFacts().appVersion,
        broadcastStatus: (status) => {
          peerAdmissions.note(status);
          pushes.publishUnsafe(hubContract, "statusChanged", status);
        },
        broadcastPeerPush: (push) =>
          pushes.publishUnsafe(hubContract, "peerPush", push),
        sharedSettings: {
          merge: (doc) =>
            Effect.provideService(
              SharedSettingsStore.merge(doc),
              SharedSettings.SharedSettings,
              settings,
            ),
        },
      });
    }),
  ),
);

export const followDeviceAccount = Layer.effectDiscard(
  Effect.gen(function* () {
    const device = yield* PeerDevice.PeerDevice;
    const shell = yield* Shell.Shell;
    const pushes = yield* HostPushes.HostPushes;
    // The device reports its link's ups and downs too, which no window asks
    // the account again for.
    let told: string | null | undefined;
    const tellWindows = (state: AccountState) =>
      Effect.suspend(() => {
        const accountId = accountIdOf(state);
        if (accountId === told) return Effect.void;
        told = accountId;
        return pushes.publish(accountContract, "changed", { accountId });
      });
    yield* device.account.pipe(
      Stream.filter((state) => state !== notStarted),
      Stream.runForEach((state) =>
        // The shell drops what it keeps for a left account before the
        // windows hear of the change.
        Effect.promise(() => noteDeviceAccount(state)).pipe(
          Effect.andThen(shell.account(state)),
          Effect.andThen(tellWindows(state)),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);

export const followDeviceSettings = Layer.effectDiscard(
  Effect.gen(function* () {
    const written = yield* (yield* StoreChanges.StoreChanges).subscribe;
    const terrier = yield* Terrier.Terrier;
    yield* written.pipe(
      Stream.filter((tables) => tables.has("device_config")),
      Stream.runForEach(() => terrier.invalidate),
      Effect.forkScoped,
    );
  }),
);
