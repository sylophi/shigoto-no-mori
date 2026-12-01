// Dev profiles: a further dev instance on this machine that is a separate
// device. The env vars reach every CLI child too, as the app itself never
// injects SHIGOMORI_DATA_DIR.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  assertDevProfileName,
  CLERK_TOKEN_STORE,
  DEV_PROFILE_ENV,
  devProfileUserData,
  CLONED_LOGIN_MARKER,
} from "../../shared/packaging/appName.mts";
import { cliDataDirName } from "../../shared/packaging/cliDist.mts";
import { flavorNames } from "@shigomori/engine/flavor";
import { byFamily, byPlatform } from "@shigomori/engine/platform";

const PROFILES_DIR = join(homedir(), `${cliDataDirName("dev")}-profiles`);

export type DevProfile = {
  name: string;
  dir: string;
  dataDir: string;
  userData: string;
};

export function devProfilePaths(name: string): DevProfile {
  assertDevProfileName(name);
  const dir = join(PROFILES_DIR, name);
  return {
    name,
    dir,
    dataDir: join(dir, "data"),
    userData: devProfileUserData(devUserDataDir(), name),
  };
}

function devUserDataDir(): string {
  const appData = byPlatform({
    darwin: join(homedir(), "Library", "Application Support"),
    linux: process.env["XDG_CONFIG_HOME"] || join(homedir(), ".config"),
    win32: process.env["APPDATA"] || join(homedir(), "AppData", "Roaming"),
  });
  return join(appData, flavorNames("dev").userDataDir);
}

export function devProfileEnv(profile: DevProfile): Record<string, string> {
  return {
    [DEV_PROFILE_ENV]: profile.name,
    SHIGOMORI_DATA_DIR: profile.dataDir,
  };
}

export type DevProfileArgs = {
  profile: string | null;
  fresh: boolean;
  // Copies the plain dev instance's Clerk sign-in, so it boots signed in.
  cloneLogin: boolean;
  rest: string[];
};

// `<name> [--fresh] [--clone-login]`
export function parsePositionalDevProfile(argv: string[]): {
  profile: DevProfile;
  args: DevProfileArgs;
} {
  const [name, ...flags] = argv;
  if (name === undefined || name.startsWith("--")) {
    throw new Error("the profile's name comes first");
  }
  const args = parseDevProfileArgs(flags);
  if (args.profile !== null) throw new Error("the name is positional here");
  if (args.rest.length > 0) {
    throw new Error(`unknown arguments ${args.rest.join(" ")}`);
  }
  return { profile: devProfilePaths(name), args };
}

export function parseDevProfileArgs(argv: string[]): DevProfileArgs {
  const out: DevProfileArgs = {
    profile: null,
    fresh: false,
    cloneLogin: false,
    rest: [],
  };
  const queue = [...argv];
  for (let arg = queue.shift(); arg !== undefined; arg = queue.shift()) {
    if (arg === "--profile") {
      out.profile = queue.shift() ?? "";
    } else if (arg.startsWith("--profile=")) {
      out.profile = arg.slice("--profile=".length);
    } else if (arg === "--fresh") {
      out.fresh = true;
    } else if (arg === "--clone-login") {
      out.cloneLogin = true;
    } else {
      out.rest.push(arg);
    }
  }
  if (out.profile === "") throw new Error("--profile needs a name");
  return out;
}

// A Chromium helper that has not noticed the kill yet can write into
// userData mid-walk (ENOTEMPTY), so it retries.
function rmTree(target: string): void {
  rmSync(target, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 100,
  });
}

// Local only: an enrolled device stays on the hub until revoked.
function wipeDevProfile(profile: DevProfile): void {
  // Holds an enrollment, or a removal the service never heard of.
  if (existsSync(join(profile.userData, "colibrii.json"))) {
    console.warn(
      `[dev-profile] ${profile.name} may still be enrolled on the device ` +
        "hub. Revoke it from another device's account page if it lingers.",
    );
  }
  for (const target of [profile.dir, profile.userData]) rmTree(target);
  console.log(`[dev-profile] wiped ${profile.name}`);
}

// Dev runs under Chromium's mock keychain on macOS and keeps tokens raw
// on Linux, so the file is portable between dev instances. Windows
// encrypts it with a key in `Local State`, which goes along.
const TOKEN_STORE_FILE = `${CLERK_TOKEN_STORE}.json`;
const CLONED_FILES = byFamily({
  posix: [TOKEN_STORE_FILE],
  windows: [TOKEN_STORE_FILE, "Local State"],
});

function requireDevLogin(): void {
  const source = join(devUserDataDir(), TOKEN_STORE_FILE);
  if (!existsSync(source)) {
    throw new Error(
      `no sign-in to clone: ${source} is missing. Sign in to the plain dev ` +
        "app (`pnpm start`) first.",
    );
  }
}

// Both instances share one Clerk client afterwards, so a Clerk sign-out in
// either ends the session for both: end a cloned profile by revoking its
// device, never with the window's Sign out button.
function cloneDevLogin(profile: DevProfile): void {
  mkdirSync(profile.userData, { recursive: true });
  for (const file of CLONED_FILES) {
    copyFileSync(join(devUserDataDir(), file), join(profile.userData, file));
  }
  // The app's sign-out paths read this.
  writeFileSync(join(profile.userData, CLONED_LOGIN_MARKER), "");
  console.log(`[dev-profile] cloned the dev sign-in into ${profile.name}`);
}

// The clone's precondition is checked before the wipe, so a missing
// sign-in cannot cost a working profile.
export function applyDevProfileFlags(
  profile: DevProfile,
  args: DevProfileArgs,
): void {
  if (args.cloneLogin) requireDevLogin();
  if (args.fresh) wipeDevProfile(profile);
  if (args.cloneLogin) cloneDevLogin(profile);
}
