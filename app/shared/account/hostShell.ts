import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import {
  mergeServiceEnv,
  resolveServiceConfig,
  type AccountServiceConfig,
} from "@shigomori/contracts/accountServiceConfig";
import type { DevicePort } from "./handlers";

// Skip .env.local in packaged builds so a planted file in cwd cannot redirect
// auth or hub URLs. The web build reads the same .env.local through Vite, so
// the name is shared.
export function serviceConfigOf(packaged: boolean): AccountServiceConfig {
  let fileEnv: Record<string, string | undefined> = {};
  if (!packaged) {
    try {
      fileEnv = parseEnv(
        readFileSync(join(process.cwd(), ".env.local"), "utf8"),
      );
    } catch {
      // No dev file.
    }
  }
  return resolveServiceConfig(
    mergeServiceEnv(fileEnv, __SM_ACCOUNT_BAKED_ENV__, process.env),
  );
}

export async function nukeSignOut(device: DevicePort): Promise<string | null> {
  return (await device.signOut())
    ? null
    : "The account service couldn't be told this device signed out.";
}
