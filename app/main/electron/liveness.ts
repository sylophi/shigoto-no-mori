import { clientSetting } from "@shigomori/contracts/schemas/config";
import { app, type BrowserWindow } from "electron";
import { rmSync } from "node:fs";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import { errorMessageOf } from "@shigomori/contracts/errors";
import {
  atomicWriteJsonSync,
  readJsonOrNullSync,
} from "../core/files/exitFiles";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { clientConfigChanges, readClientConfigSync } from "./clientConfig";
import {
  accountIdChanges,
  accountServiceConfigured,
  accountSignedIn,
} from "./account";
import { scheduleRelaunch } from "./relaunch";
import { rememberVisibilityForRestart } from "./restartVisibility";
import { log } from "@shared/log";
import { names } from "../flavor";

const keepReachableEnabled = (): boolean =>
  accountServiceConfigured() &&
  clientSetting(readClientConfigSync(), "keepReachable");

// Only packaged non-debuggable builds touch login items, never dev or test
// bundles.
export const setsLoginItem = (): boolean => app.isPackaged && !names.debuggable;

const setLoginItem = (openAtLogin: boolean) =>
  app.setLoginItemSettings({ openAtLogin });

function reconcileLaunchAtLogin(): void {
  const keepReachable = keepReachableEnabled() && accountSignedIn();
  if (!setsLoginItem()) {
    log.info(
      `[liveness] dev or test build, not touching the login item (keepReachable=${keepReachable})`,
    );
    return;
  }
  try {
    setLoginItem(keepReachable);
  } catch (error) {
    log.error(
      `[liveness] setLoginItemSettings failed: ${errorMessageOf(error)}`,
    );
  }
}

export const loginItemLayer = Layer.effectDiscard(
  Effect.forkScoped(
    Effect.suspend(() =>
      Stream.merge(
        clientConfigChanges.pipe(
          Stream.map((config) => clientSetting(config, "keepReachable")),
          Stream.changes,
        ),
        accountIdChanges,
      ).pipe(Stream.runForEach(() => Effect.sync(reconcileLaunchAtLogin))),
    ),
  ),
);

const CRASH_LOOP = { windowMs: 30_000, max: 3 };

// Coalesces windows killed together (e.g. OS memory pressure) into one budget
// hit.
const GONE_TOGETHER_MS = 1_000;

// Counted rather than timed so wall-clock jumps across restarts cannot distort
// the limit.
const FATAL_RELAUNCH = { max: 2, stableMs: 3 * 60_000 };

// Shared across recreated windows so crash loops still trip the budget.
let recentRendererCrashes: number[] = [];
let lastGiveUp: number | undefined;

export function attachRenderProcessRecovery(
  window: BrowserWindow,
  deps: {
    isShuttingDown: () => boolean;
    recreateWindow: () => void;
    onGiveUp: (sayIt: boolean) => void;
  },
): void {
  const webContents = window.webContents;
  const id = webContents.id;
  let closing = false;
  window.on("close", () => {
    closing = true;
  });
  webContents.on("render-process-gone", (_event, details) => {
    // Only the app's own teardown explains a gone renderer. An exit's reason
    // doesn't: an outside signal also reads as "killed" or "clean-exit".
    if (deps.isShuttingDown() || closing || window.isDestroyed()) return;
    const now = performance.now();
    const last = recentRendererCrashes.at(-1);
    if (last === undefined || now - last >= GONE_TOGETHER_MS) {
      recentRendererCrashes = recentRendererCrashes.filter(
        (at) => now - at < CRASH_LOOP.windowMs,
      );
      if (recentRendererCrashes.length >= CRASH_LOOP.max) {
        log.error(
          `[liveness] window ${id}'s renderer gone (${details.reason}) again, a crash loop: giving up to avoid thrashing`,
        );
        const quietly =
          lastGiveUp !== undefined && now - lastGiveUp < GONE_TOGETHER_MS;
        lastGiveUp = now;
        deps.onGiveUp(!quietly);
        // Refresh after the blocking give-up dialog so queued events from the
        // same kill stay suppressed.
        lastGiveUp = performance.now();
        return;
      }
      recentRendererCrashes.push(now);
    }
    log.error(
      `[liveness] window ${id}'s renderer gone (${details.reason}), recreating the window`,
    );
    deps.recreateWindow();
  });
  webContents.on("unresponsive", () => {
    log.warn("[liveness] renderer is unresponsive");
  });
  webContents.on("responsive", () => {
    log.info("[liveness] renderer became responsive again");
  });
}

export function installChildProcessLogging(): void {
  app.on("child-process-gone", (_event, details) => {
    log.warn(
      `[liveness] child process gone: type=${details.type} reason=${details.reason}`,
    );
  });
}

// Persisted in userData so crash-loop counters survive process relaunches.
function relaunchMarkerPath(): string {
  return join(app.getPath("userData"), "livenessRelaunch.json");
}

// Unwritable userData vetoes relaunch so it cannot loop.
const RelaunchMarkerSchema = Schema.Struct({ relaunches: Schema.Int });

function consumeRelaunchBudget(): boolean {
  let relaunches = 0;
  try {
    relaunches =
      readJsonOrNullSync(relaunchMarkerPath(), RelaunchMarkerSchema)
        ?.relaunches ?? 0;
  } catch {
    // None known.
  }
  if (relaunches >= FATAL_RELAUNCH.max) return false;
  try {
    atomicWriteJsonSync(
      relaunchMarkerPath(),
      { relaunches: relaunches + 1 },
      { mode: 0o600 },
    );
  } catch (error) {
    log.error(
      `[liveness] could not persist the relaunch marker, not relaunching: ${errorMessageOf(error)}`,
    );
    return false;
  }
  return true;
}

export function tryFatalRelaunch(rememberWindows: () => void): boolean {
  if (!keepReachableEnabled()) return false;
  if (!consumeRelaunchBudget()) {
    log.error(
      "[liveness] fatal-relaunch rate limit reached, letting the crash stand",
    );
    return false;
  }
  log.error(
    "[liveness] keepReachable is on, attempting a best-effort relaunch",
  );
  try {
    // First so any concurrent quit is treated as hurried.
    scheduleRelaunch();
    rememberWindows();
    rememberVisibilityForRestart();
  } catch (error) {
    log.error(
      `[liveness] scheduling the relaunch failed: ${errorMessageOf(error)}`,
    );
  }
  return true;
}

export function installFatalRecovery(deps: {
  isShuttingDown: () => boolean;
  rememberWindows: () => void;
}): void {
  setTimeout(() => {
    try {
      rmSync(relaunchMarkerPath(), { force: true });
    } catch (error) {
      log.warn("[liveness] could not forget the relaunches:", error);
    }
  }, FATAL_RELAUNCH.stableMs).unref();
  process.on("uncaughtException", (error) => {
    log.error("[liveness] uncaughtException:", error);
    // Use app.exit(1) instead of app.quit() because graceful quit itself may
    // have thrown.
    if (deps.isShuttingDown()) return;
    tryFatalRelaunch(deps.rememberWindows);
    app.exit(1);
  });
  // Log rather than crash on stray promise rejections.
  process.on("unhandledRejection", (reason) => {
    log.error("[liveness] unhandledRejection:", reason);
  });
}
