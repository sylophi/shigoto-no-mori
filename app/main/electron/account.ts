import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, safeStorage } from "electron";
import { CLONED_LOGIN_MARKER } from "@shared/packaging/appName.mts";
import { byPlatform } from "@shigomori/engine/platform";
import { accountContract } from "@shigomori/contracts/modules/account";
import {
  departed,
  withoutPeerState,
} from "@shigomori/contracts/schemas/config";
import type { DeviceAccount } from "@shigomori/contracts/modules/session";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { host, hostDeviceId } from "../hostProcess";
import { broadcastAll } from "../ipc/register";
import { devProfileSuffix } from "./devProfile";
import { updateClientConfig } from "./clientConfig";
import {
  defaultDesktopDeviceName,
  type DefaultDeviceName,
} from "@shared/account/defaultDeviceName";
import { detectDesktopDeviceShape } from "../core/account/defaultDeviceIcon";
import {
  accountIdOf,
  type AccountShell,
  type DevicePort,
  makeAccountHandlers,
  switchFor,
} from "@shared/account/handlers";
import { nukeSignOut, serviceConfigOf } from "@shared/account/hostShell";
import type { ProfileStore } from "@shared/account/profile";
import { profileFile } from "@shared/account/profileFile";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import {
  isConfigured,
  type AccountServiceConfig,
} from "@shigomori/contracts/accountServiceConfig";
import { envSetting } from "@shared/config";
import { warnOnFailure } from "@shared/log";
import { current as currentPlatform } from "@shigomori/engine/platform";

// Lazy because app.getPath and dev userData suffixes are only finalized after
// startup.
let cachedProfile: ProfileStore | null = null;
let cachedConfig: AccountServiceConfig | null = null;

function profile(): ProfileStore {
  return (cachedProfile ??= profileFile(app.getPath("userData")));
}

function serviceConfig(): AccountServiceConfig {
  return (cachedConfig ??= serviceConfigOf(app.isPackaged));
}

// Linux skips keychain encryption because Chromium's fallback key is hardcoded
// without a keyring, relying on 0600 file permissions instead. Regenerates if
// decryption fails.
const STORE_KEY_FILE = "device-store-key";
export function deviceStoreKey(): string | null {
  const keychain = byPlatform({ darwin: true, linux: false, win32: true });
  if (!keychain) return null;
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("The system keychain isn't available.");
  }
  const path = join(app.getPath("userData"), STORE_KEY_FILE);
  try {
    return safeStorage.decryptString(readFileSync(path));
  } catch {
    const key = randomBytes(32).toString("base64");
    writeFileSync(path, safeStorage.encryptString(key), { mode: 0o600 });
    return key;
  }
}

// Cache only settled names. Provisional answers (when scutil fails) re-probe
// next time.
let settledDefaultName: string | null = null;
let defaultNameInFlight: Promise<DefaultDeviceName> | null = null;
async function defaultDeviceName(): Promise<DefaultDeviceName> {
  if (settledDefaultName !== null) {
    return { name: settledDefaultName, provisional: false };
  }
  defaultNameInFlight ??= defaultDesktopDeviceName().finally(() => {
    defaultNameInFlight = null;
  });
  const resolved = await defaultNameInFlight;
  const name = `${resolved.name}${devProfileSuffix()}`;
  if (!resolved.provisional) settledDefaultName = name;
  return { name, provisional: resolved.provisional };
}

let detectedIconInFlight: Promise<DeviceIcon> | null = null;
function detectedDeviceIcon(): Promise<DeviceIcon> {
  detectedIconInFlight ??= detectDesktopDeviceShape();
  return detectedIconInFlight;
}

// Kick off shell probes at boot so they overlap window creation.
void defaultDeviceName();
void detectedDeviceIcon();

export function accountServiceConfigured(): boolean {
  return isConfigured(serviceConfig());
}

let reported: DeviceAccount | null = null;

export function accountSignedIn(): boolean {
  return reported !== null && accountIdOf(reported) !== null;
}

export function clerkPublishableKey(): string {
  return serviceConfig().publishableKey;
}

export function commandSwitchForHost(): string | null {
  return profile().read().acceptsCommandsFor ?? null;
}

const device: DevicePort = {
  account: () => Effect.runPromise(host().account()),
  enroll: (input) => Effect.runPromise(host().enroll(input)),
  signOut: () => Effect.runPromise(host().signOut()),
  listDevices: () => Effect.runPromise(host().listDevices()),
  renameDevice: (input) => Effect.runPromise(host().renameDevice(input)),
  setDeviceData: (input) => Effect.runPromise(host().setDeviceData(input)),
  removeDevice: (deviceId) => Effect.runPromise(host().removeDevice(deviceId)),
};

export const signOutForNuke = (): Promise<string | null> => nukeSignOut(device);

const idChanges = Effect.runSync(PubSub.unbounded<void>());
export const accountIdChanges: Stream.Stream<void> =
  Stream.fromPubSub(idChanges);

export async function accountReported(state: DeviceAccount): Promise<void> {
  const known = reported;
  reported = state;
  const after = accountIdOf(state);
  const before = known === null ? after : accountIdOf(known);
  if (known !== null && before === after) return;
  if (departed({ before, after })) {
    await warnOnFailure(
      "[account] dropping the peer-keyed client config failed",
      () => updateClientConfig(withoutPeerState),
    );
  }
  broadcastAll(accountContract, "changed", { accountId: after });
  // Switching accounts while signed in can change command access without a
  // toggle event.
  broadcastAll(
    accountContract,
    "commandAccessChanged",
    switchFor(profile().read(), state) !== null,
  );
  PubSub.publishUnsafe(idChanges, undefined);
}

const desktopAccount: AccountShell = {
  config: serviceConfig,
  device,
  profile,
  deviceId: () => hostDeviceId(),
  defaultName: defaultDeviceName,
  detectedIcon: detectedDeviceIcon,
  platform: currentPlatform(),
  sharedSignIn: () =>
    existsSync(join(app.getPath("userData"), CLONED_LOGIN_MARKER)),
  codeSignIn: envSetting("SHIGOMORI_CODE_SIGN_IN") === "1",
  changed: () =>
    broadcastAll(accountContract, "changed", {
      accountId: reported === null ? null : accountIdOf(reported),
    }),
  acceptsCommandsChanged: async (accountId) => {
    broadcastAll(accountContract, "commandAccessChanged", accountId !== null);
    await Effect.runPromise(host().acceptsCommands(accountId));
  },
};

export const accountHandlers = makeAccountHandlers(desktopAccount);
