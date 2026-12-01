import { callFailureOf } from "@shigomori/contracts/errors";
import type { AccountStatus } from "@shigomori/contracts/modules/account";
import {
  loginContract,
  type LoginStatus,
} from "@shigomori/contracts/modules/login";
import { current as currentPlatform } from "@shigomori/engine/platform";
import * as Effect from "effect/Effect";
import {
  listed,
  matchDevices,
  nameOf,
  type Named,
} from "@host/lib/control/plan";
import { deviceCalls } from "@host/process/device";
import { noteAcceptsCommands, noteDeviceAccount } from "@host/process/handlers";
import * as HostRpc from "@host/socket/hostRpc";
import { defaultDesktopDeviceName } from "@shared/account/defaultDeviceName";
import {
  accessTokenFor,
  accountIdOf,
  makeAccountHandlers,
  startCodeSignIn,
} from "@shared/account/handlers";
import { nukeSignOut, serviceConfigOf } from "@shared/account/hostShell";
import { profileFile } from "@shared/account/profileFile";
import type { HostFacts } from "@shared/hostFacts";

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

export type HeadlessAccount = ReturnType<typeof headlessAccount>;

// Built before host boot so loopback can mount loginContract. Calls await
// deviceIdOf until boot().
export function headlessAccount(facts: HostFacts) {
  const config = serviceConfigOf(facts.packaged);
  let deviceIdIs!: (deviceId: string) => void;
  const deviceIdOf = new Promise<string>((resolve) => {
    deviceIdIs = resolve;
  });
  const profile = profileFile(facts.userDataPath);

  void noteAcceptsCommands(profile.read().acceptsCommandsFor ?? null);

  const account = makeAccountHandlers({
    config: () => config,
    device: deviceCalls,
    profile: () => profile,
    deviceId: () => deviceIdOf,
    defaultName: defaultDesktopDeviceName,
    detectedIcon: async () => "server",
    platform: currentPlatform(),
    sharedSignIn: () => false,
    codeSignIn: false,
    changed: () => {},
    acceptsCommandsChanged: (accountId) => noteAcceptsCommands(accountId),
  });

  const listDevices = () =>
    Promise.resolve()
      .then(() => account.listDevices(undefined, null))
      .catch(() => {});

  const login = HostRpc.handlers(loginContract, {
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
        return Effect.runPromise(startCodeSignIn(config));
      }),
    finish: (code) =>
      accessTokenFor(config, code).pipe(
        Effect.mapError(callFailureOf),
        Effect.flatMap((accessToken) =>
          call(async () =>
            loginStatus(await account.enroll(accessToken, null)),
          ),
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
          await account.setDeviceName(
            { deviceId: await deviceIdOf, name },
            null,
          ),
        );
      }),
    setIcon: (icon) =>
      call(async () => {
        await signedIn();
        return loginStatus(
          await account.setDeviceIcon(
            { deviceId: await deviceIdOf, icon },
            null,
          ),
        );
      }),
    removeDevice: (query) =>
      call(async () => {
        await signedIn();
        const self = await deviceIdOf;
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

  return {
    login,
    setAcceptsCommands: (enabled: boolean) =>
      account.setAcceptsCommands(enabled, null),
    boot: (deviceId: string) => {
      deviceIdIs(deviceId);
      void listDevices();
      setInterval(() => void listDevices(), LIST_DEVICES_EVERY_MS).unref();
    },
    signOutForNuke: () => nukeSignOut(deviceCalls),
  };
}
