import { rmSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, powerMonitor } from "electron";
import * as Schema from "effect/Schema";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { log } from "@shared/log";
import {
  atomicWriteJsonSync,
  readJsonOrNullSync,
} from "../core/files/exitFiles";
import { current as currentPlatform } from "@shigomori/engine/platform";

const RestartVisibilitySchema = Schema.Struct({
  hidden: Schema.Boolean,
});
export type RestartVisibility = typeof RestartVisibilitySchema.Type;

function warn(what: string, error: unknown): void {
  log.warn(`[restartVisibility] ${what}: ${errorMessageOf(error)}`);
}

function markerPath(): string {
  return join(app.getPath("userData"), "restartVisibility.json");
}

export function rememberVisibilityForRestart(): void {
  if (currentPlatform() !== "darwin") return;
  try {
    const visibility: RestartVisibility = { hidden: app.isHidden() };
    const minimized = BrowserWindow.getAllWindows().some((window) =>
      window.isMinimized(),
    );
    if (!visibility.hidden && !minimized) return;
    atomicWriteJsonSync(markerPath(), visibility);
  } catch (error) {
    warn("could not write the marker", error);
  }
}

// Only save visibility on shutdown if the login item will relaunch the app.
export function rememberVisibilityAtShutdown(): void {
  powerMonitor.on("shutdown", () => {
    if (app.getLoginItemSettings().openAtLogin) rememberVisibilityForRestart();
  });
}

export function takeRestartVisibility(): RestartVisibility | null {
  if (currentPlatform() !== "darwin") return null;
  const path = markerPath();
  let visibility: RestartVisibility | null = null;
  try {
    visibility = readJsonOrNullSync(path, RestartVisibilitySchema);
  } catch (error) {
    warn("could not read the marker", error);
  }
  try {
    rmSync(path, { force: true });
  } catch (error) {
    warn("could not remove the marker", error);
  }
  return visibility;
}

// Expects windows created with show: false so they never flash before hiding or
// minimizing.
export function applyRestartVisibility(
  window: BrowserWindow,
  { hidden }: RestartVisibility,
  minimized: boolean,
): void {
  if (hidden) app.hide();
  if (minimized) window.minimize();
  else if (!hidden) window.show();
  else {
    app.once("did-become-active", () => {
      if (!window.isDestroyed()) window.show();
    });
  }
}
