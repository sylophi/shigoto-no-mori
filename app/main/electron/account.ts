import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, safeStorage } from "electron";
import { byPlatform } from "@shigomori/engine/platform";
import {
  departed,
  withoutPeerState,
} from "@shigomori/contracts/schemas/config";
import type { DeviceAccount } from "@shigomori/contracts/modules/session";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { host } from "../hostProcess";
import { updateClientConfig } from "./clientConfig";
import { accountIdOf } from "@shared/account/handlers";
import { serviceConfigOf } from "@shared/account/hostShell";
import {
  isConfigured,
  type AccountServiceConfig,
} from "@shigomori/contracts/accountServiceConfig";
import { warnOnFailure } from "@shared/log";

let cachedConfig: AccountServiceConfig | null = null;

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

// The device is the host's, so the nuke asks it.
export const signOutForNuke = async (): Promise<string | null> =>
  (await Effect.runPromise(host().signOut()))
    ? null
    : "The account service couldn't be told this device signed out.";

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
  PubSub.publishUnsafe(idChanges, undefined);
}
