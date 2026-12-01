// macOS ties keychain item ACLs to the creating binary's signing identity, so
// an ad-hoc build's item prompts every time a Developer-ID build reads it.
// Deleting it once lets the signed app recreate it.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { deleteGenericPassword } from "../core/keychain/security";
import { log } from "@shared/log";

const SAFE_STORAGE_OWNED_MARKER = "safe-storage.owned";

// Loop because security deletes only the first match across the keychain search
// list.
const MAX_DELETIONS = 8;

// Matches Electron safeStorage's exact keychain naming.
export function safeStorageItemNames(appName: string): {
  service: string;
  account: string;
} {
  return { service: `${appName} Safe Storage`, account: `${appName} Key` };
}

export function resetSafeStorageItemOnce(): void {
  const userData = app.getPath("userData");
  const marker = join(userData, SAFE_STORAGE_OWNED_MARKER);
  if (existsSync(marker)) return;
  const { service, account } = safeStorageItemNames(app.name);
  let deleted = 0;
  try {
    while (
      deleted < MAX_DELETIONS &&
      deleteGenericPassword(service, account) === "deleted"
    ) {
      deleted += 1;
    }
    mkdirSync(userData, { recursive: true });
    writeFileSync(marker, "");
  } catch (error) {
    log.warn(
      `[keychain] could not reset the "${service}" item, will retry at ` +
        `the next launch: ${errorMessageOf(error)}`,
    );
    return;
  }
  log.info(
    deleted > 0
      ? `[keychain] replaced the "${service}" item so this signed build ` +
          "owns it. Any earlier sign-in needs redoing once."
      : `[keychain] no "${service}" item to reset, so this build creates it.`,
  );
}
