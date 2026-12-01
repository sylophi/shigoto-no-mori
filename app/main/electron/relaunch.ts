import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { app } from "electron";
import { DEV_RELAUNCH_FILE_ENV } from "@shared/packaging/appName.mts";
import {
  openEnvArgs,
  relaunchEnvVars,
  type Relaunched,
} from "@shigomori/engine/relaunchEnv";
import { byPlatform } from "@shigomori/engine/platform";
import { dataDir, dataDirSource } from "@shared/paths";
import { debugPortOpened } from "./devCdp";
import { deepLinkRoute } from "./deepLink";
import { updateEndpoints } from "@shared/updater/endpoints";
import { log } from "@shared/log";
import { envSetting } from "@shared/config";
import { QUIT_AFTER_ANSWER_MS } from "@shared/updater/machine";

let requested = false;

// Under pnpm dev, forge exits with Electron and kills Vite. Signal the dev
// launcher via marker file instead.
const devRelaunchMarker = envSetting(DEV_RELAUNCH_FILE_ENV);

// macOS loginwindow kills app.relaunch() children as subordinate processes when
// the parent quits. Launch a detached waiter to reopen the bundle via
// LaunchServices after this PID exits.
function relaunchThroughLaunchServices(carried: Relaunched): void {
  // <bundle>/Contents/MacOS/<executable>
  const bundle = dirname(dirname(dirname(app.getPath("exe"))));
  const args = process.argv.slice(1);
  const open = [
    "-n",
    ...openEnvArgs(carried),
    "-a",
    bundle,
    ...(args.length > 0 ? ["--args", ...args] : []),
  ];
  spawn(
    "/bin/sh",
    [
      "-c",
      'while kill -0 "$0" 2>/dev/null; do sleep 0.05; done; exec /usr/bin/open "$@"',
      String(process.pid),
      ...open,
    ],
    { detached: true, stdio: "ignore" },
  ).unref();
}

// Strip launch deep links so they are not re-opened on restart.
function relaunchThroughElectron(carried: Relaunched): void {
  Object.assign(process.env, relaunchEnvVars(carried));
  app.relaunch({
    args: process.argv.slice(1).filter((arg) => deepLinkRoute(arg) === null),
  });
}

export function scheduleRelaunch(): void {
  if (requested) return;
  requested = true;
  if (devRelaunchMarker !== undefined) {
    try {
      writeFileSync(devRelaunchMarker, "");
      return;
    } catch (error) {
      // Fall through to normal relaunch rather than leaving the app on a moved
      // data dir.
      log.warn(`[relaunch] could not write the dev marker: ${error}`);
    }
  }
  byPlatform({
    darwin: relaunchThroughLaunchServices,
    linux: relaunchThroughElectron,
    win32: relaunchThroughElectron,
  })({
    ...updateEndpoints(),
    dataDir: dataDirSource() === "env" ? dataDir() : undefined,
    debugPort: debugPortOpened(),
  });
}

export function relaunchApp(): void {
  scheduleRelaunch();
  app.quit();
}

// Schedule immediately so a manual quit during the delay still relaunches as
// hurried.
export function relaunchAppUnattended(): void {
  if (requested) return;
  scheduleRelaunch();
  setTimeout(() => app.quit(), QUIT_AFTER_ANSWER_MS);
}

// Makes the quit hurried. A cancelled busy prompt would leave the app on a data
// dir that moved.
export function isRelaunching(): boolean {
  return requested;
}
