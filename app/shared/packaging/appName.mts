// Node builtins only so plain node scripts can import this without a bundler.
import { join } from "node:path";

export const CLERK_TOKEN_STORE = "clerk-tokens";

export const DEV_PROFILE_ENV = "SHIGOMORI_PROFILE";

export const CLONED_LOGIN_MARKER = "clerk-tokens.cloned";

export const DEV_RELAUNCH_FILE_ENV = "SHIGOMORI_DEV_RELAUNCH_FILE";

const DEV_PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function assertDevProfileName(name: string): void {
  if (!DEV_PROFILE_NAME.test(name)) {
    throw new Error(
      `${JSON.stringify(name)} is not a profile name (lowercase letters, ` +
        "digits and dashes, up to 32 characters).",
    );
  }
}

export function profileFromEnv(
  packaged: boolean,
  env: Record<string, string | undefined>,
): string | null {
  if (packaged) return null;
  const raw = env[DEV_PROFILE_ENV]?.trim() ?? "";
  if (raw === "") return null;
  assertDevProfileName(raw);
  return raw;
}

export const DEV_PROFILES_DIR = "profiles";

export function devProfileUserData(
  devUserData: string,
  profile: string,
): string {
  return join(devUserData, DEV_PROFILES_DIR, profile);
}

export function devProfileNameSuffix(profile: string): string {
  return ` [${profile}]`;
}
