// A wrapper process, not a forge preStart hook: electron/index.js computes
// the executable path at first require, before any hook runs, so the
// bundle override must be in forge's environment from the start.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEV_RELAUNCH_FILE_ENV } from "../shared/packaging/appName.mts";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { appRoot } from "./lib/appRoot.mts";
import { ensureDevBundle, superviseChild } from "./lib/devBundle.mts";
import {
  applyDevProfileFlags,
  devProfileEnv,
  devProfilePaths,
  parseDevProfileArgs,
} from "./lib/devProfile.mts";

let forgeArgs: string[] = [];
try {
  const args = parseDevProfileArgs(process.argv.slice(2));
  forgeArgs = args.rest;
  if (args.profile === null) {
    if (args.fresh || args.cloneLogin) {
      throw new Error(
        "--fresh and --clone-login apply to a profile: pass --profile <name>",
      );
    }
  } else {
    const profile = devProfilePaths(args.profile);
    applyDevProfileFlags(profile, args);
    Object.assign(process.env, devProfileEnv(profile));
    console.log(
      `[dev-electron] profile ${profile.name}: data dir ${profile.dataDir}`,
    );
  }
} catch (error) {
  console.error(`[dev-electron] ${errorMessageOf(error)}`);
  process.exit(1);
}

// A stale override would poison the bundle's srcApp resolution and leak
// into the child.
delete process.env.ELECTRON_OVERRIDE_DIST_PATH;

if (process.platform === "darwin") {
  try {
    process.env.ELECTRON_OVERRIDE_DIST_PATH = ensureDevBundle();
  } catch (error) {
    // Degrades to the stock Electron binary: dev runs, social sign-in doesn't.
    console.warn(
      `[dev-electron] dev app bundle failed, launching unbundled: ${error}`,
    );
  }
}

// Ubuntu 24.04 and later refuse Chromium's sandbox to an Electron run
// from node_modules (its helper isn't root's), and it aborts at start.
if (process.platform === "linux") process.env.ELECTRON_DISABLE_SANDBOX = "1";

// Forge exits with Electron, so a relaunch the app asks for is ours.
const relaunchMarker = join(tmpdir(), `shigomori-dev-relaunch-${process.pid}`);
process.env[DEV_RELAUNCH_FILE_ENV] = relaunchMarker;
process.on("exit", () => rmSync(relaunchMarker, { force: true }));

function launchForge(): ChildProcess {
  return spawn(
    process.execPath,
    [
      join(
        appRoot,
        "node_modules",
        "@electron-forge",
        "cli",
        "dist",
        "electron-forge.js",
      ),
      "start",
      ...forgeArgs,
    ],
    { cwd: appRoot, stdio: "inherit" },
  );
}

superviseChild(launchForge(), "electron-forge", () => {
  if (!existsSync(relaunchMarker)) return undefined;
  rmSync(relaunchMarker, { force: true });
  console.log("[dev-electron] the app asked for a relaunch, restarting");
  return launchForge();
});
