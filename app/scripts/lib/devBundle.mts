// The per-worktree dev app bundle on macOS. macOS routes the
// shigomori-dev:// sign-in callback only to a bundle whose Info.plist
// claims the scheme, so the dev app runs from a registered clone of
// Electron.app. The last dev worktree launched owns the deep links.
// Never touch node_modules/electron itself: pnpm hard-links it from a
// shared store, so an edit there bleeds into every other worktree.
import { type ChildProcess, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { flavorNames } from "@shigomori/engine/flavor";
import {
  APPLE_EVENTS_USAGE_DESCRIPTION,
  LOCAL_NETWORK_USAGE_DESCRIPTION,
  NETWORK_VOLUMES_USAGE_DESCRIPTION,
  REMOVABLE_VOLUMES_USAGE_DESCRIPTION,
} from "../../shared/packaging/infoPlist.mts";
import { rendererSchemeName } from "../../shared/packaging/rendererScheme.mts";

import { appRoot, repoRoot } from "./appRoot.mts";

const require = createRequire(import.meta.url);
// Bump when the bundle recipe changes shape, so existing clones rebuild.
const BUNDLE_LAYOUT = 3;

const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Versions/A" +
  "/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister";

const runtimeDir = join(appRoot, ".electron-dev");
const distDir = join(runtimeDir, "dist");
const appPath = join(distDir, "Electron.app");
const bundleExecutable = join(appPath, "Contents", "MacOS", "Electron");

function plutilReplace(
  plist: string,
  key: string,
  type: "string" | "json",
  value: string,
): void {
  execFileSync("plutil", ["-replace", key, `-${type}`, value, plist]);
}

// The path hash keeps two worktrees with the same basename apart. From the
// worktree root, not app/: macOS keys a bundle's permissions to its id.
function worktreeSuffix(): string {
  const name = basename(repoRoot)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hash = createHash("sha256").update(repoRoot).digest("hex").slice(0, 8);
  return `${name}-${hash}`;
}

export function stockElectronExecutable(): string {
  return require("electron") as string;
}

// A peer runs from it so the OS sees one app. It never builds or
// registers it.
export function devBundleExecutable(): string | null {
  return existsSync(bundleExecutable) ? bundleExecutable : null;
}

// Returns the dist dir for ELECTRON_OVERRIDE_DIST_PATH.
export function ensureDevBundle(): string {
  // The clone must keep Electron.app's inner layout: forge resolves the
  // executable inside the override dir the same way.
  const srcApp = resolve(stockElectronExecutable(), "..", "..", "..");
  const electronVersion = require("electron/package.json").version as string;

  const devName = flavorNames("dev").appName;
  const bundleId = `${flavorNames("dev").bundleId}.${worktreeSuffix()}`;
  const scheme = rendererSchemeName("dev");
  const stampPath = join(runtimeDir, "stamp.json");

  // Only the values baked into the bundle, so a no-op edit here doesn't
  // rebuild.
  const stamp = JSON.stringify({
    layout: BUNDLE_LAYOUT,
    electronVersion,
    bundleId,
    scheme,
    devName,
    LOCAL_NETWORK_USAGE_DESCRIPTION,
    APPLE_EVENTS_USAGE_DESCRIPTION,
    REMOVABLE_VOLUMES_USAGE_DESCRIPTION,
    NETWORK_VOLUMES_USAGE_DESCRIPTION,
  });
  const usable = existsSync(bundleExecutable);
  const fresh =
    usable &&
    existsSync(stampPath) &&
    readFileSync(stampPath, "utf8") === stamp;

  if (!fresh) {
    // A live dev app's helper respawns would hit unlinked files.
    if (usable && processRunningFrom(appPath)) {
      console.warn(
        "[dev-electron] bundle is stale but in use by a running dev app, reusing it",
      );
    } else {
      console.log(`[dev-electron] building dev app bundle (${bundleId})`);
      rmSync(runtimeDir, { recursive: true, force: true });
      mkdirSync(distDir, { recursive: true });
      try {
        // APFS clonefile.
        execFileSync("cp", ["-Rc", srcApp, appPath]);
      } catch (error) {
        console.warn(`[dev-electron] clonefile failed (${error}), full copy`);
        rmSync(appPath, { recursive: true, force: true });
        execFileSync("cp", ["-R", srcApp, appPath]);
      }

      const plist = join(appPath, "Contents", "Info.plist");
      plutilReplace(plist, "CFBundleIdentifier", "string", bundleId);
      plutilReplace(plist, "CFBundleName", "string", devName);
      plutilReplace(plist, "CFBundleDisplayName", "string", devName);
      // So a dev build's first LAN dial and terminal tool get their prompts
      // too.
      for (const [key, description] of Object.entries({
        NSLocalNetworkUsageDescription: LOCAL_NETWORK_USAGE_DESCRIPTION,
        NSAppleEventsUsageDescription: APPLE_EVENTS_USAGE_DESCRIPTION,
        NSRemovableVolumesUsageDescription: REMOVABLE_VOLUMES_USAGE_DESCRIPTION,
        NSNetworkVolumesUsageDescription: NETWORK_VOLUMES_USAGE_DESCRIPTION,
      })) {
        plutilReplace(plist, key, "string", description);
      }
      plutilReplace(
        plist,
        "CFBundleURLTypes",
        "json",
        JSON.stringify([
          { CFBundleURLName: devName, CFBundleURLSchemes: [scheme] },
        ]),
      );

      // The plist edits broke Electron's ad-hoc seal. Top level only: --deep
      // would spend ~600 ms re-signing the untouched frameworks.
      execFileSync("codesign", ["--force", "--sign", "-", appPath]);
      writeFileSync(stampPath, stamp);
    }
  }

  // Both every launch: the default-handler set is what hands the scheme to
  // the most recently launched worktree.
  execFileSync(LSREGISTER, ["-f", appPath]);
  execFileSync("osascript", [
    "-l",
    "JavaScript",
    "-e",
    "ObjC.import('CoreServices'); " +
      `$.LSSetDefaultHandlerForURLScheme($('${scheme}'), $('${bundleId}'));`,
  ]);
  return distDir;
}

function processRunningFrom(bundle: string): boolean {
  try {
    execFileSync("pgrep", ["-f", bundle], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// Forwards direct signals instead of orphaning the child with its ports
// and the single-instance lock. `relaunch` is asked on every plain exit
// (the app asked to be restarted).
export function superviseChild(
  first: ChildProcess,
  label: string,
  relaunch?: () => ChildProcess | undefined,
): void {
  let child = first;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => child.kill(signal));
  }
  const watch = (target: ChildProcess): void => {
    target.on("error", (error) => {
      console.error(`[dev] failed to launch ${label}: ${error}`);
      process.exit(1);
    });
    target.on("exit", (code, signal) => {
      const interrupted = signal === "SIGINT" || signal === "SIGTERM";
      const next = interrupted ? undefined : relaunch?.();
      if (next !== undefined) {
        child = next;
        watch(next);
        return;
      }
      process.exit(interrupted ? 0 : (code ?? 1));
    });
  };
  watch(first);
}
