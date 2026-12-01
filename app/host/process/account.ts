// The device's account in the host: the calls every window makes, the device
// calls under them, and what follows the account or the command switch
// changing.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AccountState } from "@colibrii/sdk";
import type { ContractModule } from "@shigomori/contracts/contract";
import { callFailureOf } from "@shigomori/contracts/errors";
import { accountContract } from "@shigomori/contracts/modules/account";
import type { EffectHandlers, Handlers } from "@shigomori/contracts/types";
import {
  byHostKind,
  current as currentPlatform,
} from "@shigomori/engine/platform";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as DeviceId from "@host/lib/config/DeviceId";
import {
  type Account,
  type AccountFacts,
  HostAccount,
  UNREPORTED,
} from "@host/lib/HostAccount";
import * as HostPushes from "@host/lib/HostPushes";
import * as PeerDevice from "@host/lib/PeerDevice";
import * as SharedSettingsStore from "@host/lib/sharedSettings/store";
import { MirrorEngine } from "@host/mirror/MirrorEngine";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import * as PortForwards from "@host/portForward/PortForwards";
import * as HostRpc from "@host/socket/hostRpc";
import { detectDesktopDeviceShape } from "@shared/account/defaultDeviceIcon";
import { settledDeviceName } from "@shared/account/defaultDeviceName";
import { devicePortOf } from "@shared/account/deviceInfo";
import {
  accountIdOf,
  type DevicePort,
  makeAccountHandlers,
} from "@shared/account/handlers";
import { serviceConfigOf } from "@shared/account/hostShell";
import type { ProfileStore } from "@shared/account/profile";
import { profileFile } from "@shared/account/profileFile";
import { envSetting } from "@shared/config";
import type { HandlerContext } from "@shared/ipc/transport";
import { warnOnFailure } from "@shared/log";
import {
  CLONED_LOGIN_MARKER,
  DEV_PROFILE_ENV,
  devProfileNameSuffix,
  profileFromEnv,
} from "@shared/packaging/appName.mts";
import type { AccountServiceConfig } from "@shigomori/contracts/accountServiceConfig";
import { hostFacts } from "./facts";
import * as Graph from "./graph";

const current = (): Account =>
  Graph.readNow(
    Effect.flatMap(HostAccount, (it) => it.current),
    () => UNREPORTED,
  );

export function acceptsPeerCommands(): boolean {
  return current().facts?.acceptsCommands === true;
}

// Read at first use: the facts arrive after this module loads.
let config: AccountServiceConfig | undefined;
export const serviceConfig = (): AccountServiceConfig =>
  (config ??= serviceConfigOf(hostFacts().packaged));

let profile: ProfileStore | undefined;
const profileNow = (): ProfileStore =>
  (profile ??= profileFile(hostFacts().userDataPath));

const stopPortForwardsTo = (
  keep: (deviceId: string) => boolean,
): Promise<void> =>
  Graph.runIfUp(
    Effect.flatMap(PortForwards.PortForwards, (engine) =>
      engine.stopForwardsTo(keep),
    ),
  );

function teardownStep(what: string, run: () => unknown): Promise<void> {
  return warnOnFailure(`[account] ${what} failed`, run);
}

async function applyAccount(next: AccountFacts | null): Promise<void> {
  const previous = await Graph.run(
    Effect.flatMap(HostAccount, (account) => account.set(next)),
  );
  const leaving =
    previous.facts !== null &&
    (next === null || next.accountId !== previous.facts.accountId);
  const first = !previous.reported;
  if (leaving) {
    await stopPortForwardsTo(() => false);
    await teardownStep("the mirror sweep", () =>
      Graph.run(Effect.flatMap(MirrorEngine, (engine) => engine.leaveAccount)),
    );
  }
  if (!first && previous.facts?.acceptsCommands !== next?.acceptsCommands) {
    await Graph.run(
      HostPushes.push(
        accountContract,
        "commandAccessChanged",
        acceptsPeerCommands(),
      ),
    );
  }
  if (leaving) {
    await teardownStep("dropping the shared settings", () =>
      Graph.run(SharedSettingsStore.clear),
    );
  }
}

let reportedAccount: string | null | undefined;

// The switch is read from the profile, its one owner.
const applyNow = (): Promise<void> =>
  reportedAccount === undefined
    ? Promise.resolve()
    : applyAccount(
        reportedAccount === null
          ? null
          : {
              accountId: reportedAccount,
              acceptsCommands:
                profileNow().read().acceptsCommandsFor === reportedAccount,
            },
      );

export function noteDeviceAccount(state: AccountState): Promise<void> {
  // Pre-Colibrii installs boot signed out while waiting to re-enroll. Keep
  // account unknown so mirror sweep does not terminate existing sessions before
  // sign-in.
  if (
    reportedAccount === undefined &&
    Predicate.isTagged(state, "SignedOut") &&
    !state.removed &&
    profileNow().enrolledBefore()
  ) {
    return Promise.resolve();
  }
  const next = accountIdOf(state);
  if (next === reportedAccount) return Promise.resolve();
  reportedAccount = next;
  return applyNow();
}

let lastMembership = new Set<string>();

const endWithDeparted = (stillOn: (deviceId: string) => boolean): void => {
  void Graph.run(
    Effect.flatMap(MirrorLedger, (ledger) =>
      ledger.endMirrorsWithPeers(
        stillOn,
        "The other device left the account. The copy stays as a worktree.",
      ),
    ),
  ).catch(() => {});
  // Forwards follow account membership rather than live presence so sleeping
  // peers keep them.
  void stopPortForwardsTo(stillOn);
};

function noteAccountDevices(deviceIds: ReadonlyArray<string>): void {
  // Deduplicate because device lists refresh on every window focus.
  const onAccount = new Set(deviceIds);
  const same =
    onAccount.size === lastMembership.size &&
    [...onAccount].every((id) => lastMembership.has(id));
  if (same) return;
  lastMembership = onAccount;
  endWithDeparted((deviceId) => onAccount.has(deviceId));
}

function noteDeviceRemoved(removed: string): void {
  lastMembership.delete(removed);
  endWithDeparted((deviceId) => deviceId !== removed);
}

const onDevice = devicePortOf((call) =>
  Graph.run(Effect.flatMap(PeerDevice.PeerDevice, call)),
);

export const deviceCalls: DevicePort = {
  ...onDevice,
  listDevices: async () => {
    const devices = await onDevice.listDevices();
    noteAccountDevices(devices.map((device) => device.deviceId));
    return devices;
  },
  removeDevice: async (deviceId) => {
    await onDevice.removeDevice(deviceId);
    noteDeviceRemoved(deviceId);
  },
};

const tellWindows = (accountId: string | null): Promise<void> =>
  Graph.run(HostPushes.push(accountContract, "changed", { accountId }));

// What the device last reported, told to the windows as it changes.
let toldAccount: string | null | undefined;
export function tellAccount(state: AccountState): Promise<void> {
  const accountId = accountIdOf(state);
  if (accountId === toldAccount) return Promise.resolve();
  toldAccount = accountId;
  return tellWindows(accountId);
}

let detectedIcon: ReturnType<typeof detectDesktopDeviceShape> | undefined;

export const account = makeAccountHandlers({
  config: serviceConfig,
  device: deviceCalls,
  profile: profileNow,
  deviceId: () => Graph.run(DeviceId.current),
  defaultName: settledDeviceName(() => {
    const facts = hostFacts();
    const name = profileFromEnv(facts.packaged, {
      [DEV_PROFILE_ENV]: envSetting(DEV_PROFILE_ENV),
    });
    return name === null ? "" : devProfileNameSuffix(name);
  }),
  detectedIcon: () =>
    byHostKind({
      app: () => (detectedIcon ??= detectDesktopDeviceShape()),
      headless: async () => "server" as const,
    })(),
  platform: currentPlatform(),
  sharedSignIn: () =>
    existsSync(join(hostFacts().userDataPath, CLONED_LOGIN_MARKER)),
  codeSignIn: envSetting("SHIGOMORI_CODE_SIGN_IN") === "1",
  changed: async () => tellWindows(accountIdOf(await deviceCalls.account())),
  acceptsCommandsChanged: applyNow,
});

const effects = <M extends ContractModule>(
  calls: Handlers<M, HandlerContext>,
) =>
  Object.fromEntries(
    Object.entries<(input: never, ctx: HandlerContext) => unknown>(calls).map(
      ([key, handler]) => [
        key,
        (input: never, ctx: HandlerContext) =>
          Effect.tryPromise({
            try: async () => handler(input, ctx),
            catch: callFailureOf,
          }),
      ],
    ),
  ) as EffectHandlers<M, HandlerContext>;

export const accountHandlers = HostRpc.handlers(
  accountContract,
  effects(account),
);
