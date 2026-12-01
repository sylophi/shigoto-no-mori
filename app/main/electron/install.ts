import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { app, shell } from "electron";
import { removeCliLaunchers } from "@shared/cliLaunchers";
import { rendererSchemeName } from "@shared/packaging/rendererScheme.mts";
import { windowsUpdateExe } from "@shigomori/engine/windowsInstall";
import { flavor, names } from "../flavor";
import { appPlace } from "./appPlace";

// In dev, Electron's own exe needs the app path passed ahead of the URL.
export function registerScheme(): void {
  const scheme = rendererSchemeName(flavor);
  if (app.isPackaged) {
    app.setAsDefaultProtocolClient(scheme);
  } else {
    app.setAsDefaultProtocolClient(scheme, process.execPath, [
      app.getAppPath(),
    ]);
  }
}

function removeNotificationShortcut(): void {
  const shortcut = path.join(
    app.getPath("appData"),
    "Microsoft\\Windows\\Start Menu\\Programs",
    `${names.appName}.lnk`,
  );
  if (!existsSync(shortcut)) return;
  const clsid = shell.readShortcutLink(shortcut).toastActivatorClsid;
  // Guard against deleting the entire HKCU\Software\Classes\CLSID key if empty.
  if (clsid) {
    spawnSync("reg", [
      "delete",
      `HKCU\\Software\\Classes\\CLSID\\${clsid}`,
      "/f",
    ]);
  }
  rmSync(shortcut);
}

// A Squirrel-to-Velopack upgrade boots once from Squirrel's app-<version> dir with
// Squirrel's Update.exe still at root. Retry replacing it once Squirrel releases the lock.
export function movedToVelopack(): boolean {
  const folder = path.dirname(process.execPath);
  if (!app.isPackaged || !path.basename(folder).startsWith("app-")) {
    return false;
  }
  const velopack = path.join(folder, "Squirrel.exe");
  const updateExe = windowsUpdateExe(process.resourcesPath);
  if (!readFileSync(velopack).equals(readFileSync(updateExe))) {
    for (let tries = 0; ; tries++) {
      try {
        copyFileSync(velopack, updateExe);
        break;
      } catch {
        if (tries === 120) return false;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
      }
    }
  }
  spawn(updateExe, ["start"], { detached: true, stdio: "ignore" }).unref();
  return true;
}

// Velopack and Squirrel launch the app with lifecycle flags and wait for exit.
export function handledInstallHook(): boolean {
  const hook = process.argv[1] ?? "";
  if (hook === "--veloapp-uninstall") {
    removeNotificationShortcut();
    app.removeAsDefaultProtocolClient(rendererSchemeName(flavor));
    app.setLoginItemSettings({ openAtLogin: false });
    removeCliLaunchers(appPlace());
  }
  return hook.startsWith("--veloapp-") || hook.startsWith("--squirrel-");
}
