import { callFailureOf } from "@shigomori/contracts/errors";
import type { AccountStatus } from "@shigomori/contracts/modules/account";
import {
  loginContract,
  type LoginStatus,
} from "@shigomori/contracts/modules/login";
import * as Effect from "effect/Effect";
import {
  listed,
  matchDevices,
  nameOf,
  type Named,
} from "@host/lib/control/plan";
import * as DeviceId from "@host/lib/config/DeviceId";
import {
  account,
  deviceCalls,
  noteDeviceAccount,
  serviceConfig,
} from "@host/process/account";
import * as Graph from "@host/process/graph";
import * as HostRpc from "@host/socket/hostRpc";
import {
  accessTokenFor,
  accountIdOf,
  startCodeSignIn,
} from "@shared/account/handlers";
import { nukeSignOut } from "@shared/account/hostShell";

const call = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: callFailureOf });

// Poll periodically since a headless host has no window focus events.
const LIST_DEVICES_EVERY_MS = 10 * 60_000;

const loginStatus = ({
  signedIn,
  deviceName,
  deviceIcon,
}: AccountStatus): LoginStatus => ({ signedIn, deviceName, deviceIcon });

const signedIn = async () => {
  if (accountIdOf(await deviceCalls.account()) === null) {
    throw new Error("This machine isn't signed in. `login` signs it in.");
  }
};

// Waits for the host: the device and the profile are its own.
const deviceId = () => Graph.run(DeviceId.current);

const listDevices = () =>
  Promise.resolve()
    .then(() => account.listDevices(undefined, null))
    .catch(() => {});

export function followAccountDevices(): void {
  void listDevices();
  setInterval(() => void listDevices(), LIST_DEVICES_EVERY_MS).unref();
}

export const signOutForNuke = () => nukeSignOut(deviceCalls);

export const login = HostRpc.handlers(loginContract, {
  status: () =>
    call(async () => loginStatus(await account.status(undefined, null))),
  start: () =>
    call(async () => {
      const status = await account.status(undefined, null);
      if (status.signedIn) {
        throw new Error(
          `This machine is signed in already, as ${status.deviceName}. Sign out first.`,
        );
      }
      return Effect.runPromise(startCodeSignIn(serviceConfig()));
    }),
  finish: (code) =>
    accessTokenFor(serviceConfig(), code).pipe(
      Effect.mapError(callFailureOf),
      Effect.flatMap((accessToken) =>
        call(async () => loginStatus(await account.enroll(accessToken, null))),
      ),
    ),
  // Notify host even if already signed out so any pending upgrade hold is
  // released.
  signOut: () =>
    call(async () => {
      await account.signOut(undefined, null);
      await noteDeviceAccount(await deviceCalls.account());
    }),
  rename: (name) =>
    call(async () => {
      await signedIn();
      return loginStatus(
        await account.setDeviceName({ deviceId: await deviceId(), name }, null),
      );
    }),
  setIcon: (icon) =>
    call(async () => {
      await signedIn();
      return loginStatus(
        await account.setDeviceIcon({ deviceId: await deviceId(), icon }, null),
      );
    }),
  removeDevice: (query) =>
    call(async () => {
      await signedIn();
      const self = await deviceId();
      const peers = (await account.listDevices(undefined, null)).filter(
        (peer) => peer.deviceId !== self,
      );
      const matched = matchDevices(peers, query).map((peer) => ({
        deviceId: peer.deviceId,
        name: nameOf(peer),
      }));
      if (matched.length === 0) {
        throw new Error(
          `No other device on the account goes by "${query}". \`devices\` lists them.`,
        );
      }
      if (matched.length > 1) {
        throw new Error(
          `"${query}" picks ${listed(matched)}. Give more of the name or its id.`,
        );
      }
      const [removed] = matched as [Named];
      await account.revokeDevice(removed.deviceId, null);
      return removed.name;
    }),
});
