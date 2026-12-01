import { join } from "node:path";
import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  dialog,
  nativeTheme,
  type Rectangle,
  screen,
  type TitleBarOverlayOptions,
  type WebContents,
} from "electron";
import * as Schema from "effect/Schema";
import {
  clientSetting,
  storedClientSetting,
} from "@shigomori/contracts/schemas/config";
import { windowContract } from "@shigomori/contracts/modules/window";
import { navContract } from "@shigomori/contracts/modules/nav";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { isTerminalsWindow } from "@shigomori/contracts/worktreePage";
import { log } from "@shared/log";
import {
  atomicWriteJsonSync,
  readJsonOrNullSync,
} from "../core/files/exitFiles";
import {
  APP_VERSION_FLAG,
  CLERK_PK_FLAG,
  DEV_BUILD_FLAG,
  LAB_FLAG,
  ROUTE_FLAG,
  SIDEBAR_RIGHT_FLAG,
  startedForLab,
} from "../argFlags";
import { names } from "../flavor";
import { noteWindowFocused, noteWindowGainedFocus } from "../hostProcess";
import { clerkPublishableKey } from "./account";
import { broadcast } from "../ipc/register";
import { rendererSchemeUrl } from "./clerk";
import {
  applyThemeSource,
  readClientConfigSync,
  updateClientConfig,
} from "./clientConfig";
import { attachContextMenu } from "./contextMenu";
import { attachRenderProcessRecovery } from "./liveness";
import { forgetWindowMenu, noteMenuWindowFocused } from "./menu";
import {
  applyRestartVisibility,
  type RestartVisibility,
} from "./restartVisibility";
import {
  byFamily,
  current as currentPlatform,
} from "@shigomori/engine/platform";

const HOME_ROUTE = "/";
const MIGRATION_ROUTE = "/migration";

const CASCADE = 24;

const BoundsSchema = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});

const SizeSchema = Schema.NullOr(
  Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
);

const RememberedSchema = Schema.Array(
  Schema.Struct({
    route: Schema.String,
    bounds: BoundsSchema,
    minimized: Schema.Boolean,
  }),
);
type Remembered = (typeof RememberedSchema.Type)[number];

type Held = {
  readonly window: BrowserWindow;
  // Saved so closed or destroyed windows can still be looked up.
  readonly id: number;
  route: string;
  bounds: Rectangle;
  minimized: boolean;
  // Extra width requested for side terminals (page px), applied width, and left
  // shift.
  wanted: number;
  widened: number;
  shifted: number;
  deepLink: string | null;
  // Renderer crash-looped and recovery gave up. Never raise.
  dead: boolean;
};

// Least recently focused first.
const held: Held[] = [];

const closedListeners = new Set<(windowId: number) => void>();

let terminalsSize: typeof SizeSchema.Type = null;

let lastClosed: Remembered | null = null;

let started = false;
let launchLink: string | null = null;

let isShuttingDown: () => boolean = () => false;

let migrating = false;

function rememberedPath(): string {
  return join(app.getPath("userData"), "windows.json");
}

function terminalsSizePath(): string {
  return join(app.getPath("userData"), "terminalsWindow.json");
}

function find(windowId: number | undefined): Held | undefined {
  return held.find((entry) => entry.id === windowId);
}

// Strip temporary side-terminal widening before saving or cascading bounds.
function ownBounds(entry: Held): Rectangle {
  return {
    ...entry.bounds,
    x: entry.bounds.x + entry.shifted,
    width: entry.bounds.width - entry.widened,
  };
}

function recordOf(entry: Held): Remembered {
  return {
    route: entry.route,
    bounds: ownBounds(entry),
    minimized: entry.minimized,
  };
}

function onScreen(bounds: Rectangle): boolean {
  return screen.getAllDisplays().some(({ workArea }) => {
    const left = Math.max(bounds.x, workArea.x);
    const top = Math.max(bounds.y, workArea.y);
    const right = Math.min(
      bounds.x + bounds.width,
      workArea.x + workArea.width,
    );
    const bottom = Math.min(
      bounds.y + bounds.height,
      workArea.y + workArea.height,
    );
    return right - left > 0 && bottom - top > 0;
  });
}

function placement(bounds: Rectangle | undefined): Partial<Rectangle> {
  if (bounds === undefined) return { width: 920, height: 720 };
  return onScreen(bounds)
    ? bounds
    : { width: bounds.width, height: bounds.height };
}

const hasPage = (entry: Held): boolean =>
  !entry.dead &&
  !entry.window.isDestroyed() &&
  !entry.window.webContents.isCrashed();

function frontmost(): Held | undefined {
  return held.findLast(hasPage);
}

function pageTaker(): Held | undefined {
  return held.findLast(
    (entry) => hasPage(entry) && !isTerminalsWindow(entry.route),
  );
}

function raise(entry: Held): void {
  if (entry.window.isMinimized()) entry.window.restore();
  entry.window.show();
  entry.window.focus();
}

// Centers the 14pt traffic lights on y=23 to align with renderer title bars.
const INSET_TRAFFIC_LIGHTS: BrowserWindowConstructorOptions = {
  titleBarStyle: "hiddenInset",
  trafficLightPosition: { x: 16, y: 16 },
};

// Matches the app's light/dark canvas before first paint and during resize.
function canvasColor(): string {
  return nativeTheme.shouldUseDarkColors ? "#171a1c" : "#faf6ee";
}

type Frame = {
  readonly options: () => BrowserWindowConstructorOptions;
  readonly flags: readonly string[];
  readonly recolor: (window: BrowserWindow) => void;
};

const TRAFFIC_LIGHTS: Frame = {
  options: () => INSET_TRAFFIC_LIGHTS,
  flags: [],
  recolor: () => {},
};

// Windows places caption buttons top-right, so the sidebar moves right to host
// them. Transparent background lets the sidebar show through while its hue sets
// the hover shade.
const CAPTION_BUTTONS: Frame = {
  options: () => ({
    titleBarStyle: "hidden",
    titleBarOverlay: { height: 32, ...captionColors() },
  }),
  flags: [SIDEBAR_RIGHT_FLAG],
  recolor: (window) => window.setTitleBarOverlay(captionColors()),
};

function captionColors(): TitleBarOverlayOptions {
  return nativeTheme.shouldUseDarkColors
    ? { color: "#00000000", symbolColor: "#ffffff" }
    : { color: "#ffffff00", symbolColor: "#000000" };
}

const FRAME = byFamily({
  posix: TRAFFIC_LIGHTS,
  windows: CAPTION_BUTTONS,
});

function create(
  route: string,
  options: {
    readonly bounds?: Rectangle;
    readonly restart?: {
      readonly visibility: RestartVisibility;
      readonly minimized: boolean;
    };
  } = {},
): Held {
  if (migrating) route = MIGRATION_ROUTE;
  // Set native theme before BrowserWindow creation so first paint uses the
  // right color.
  applyThemeSource(readClientConfigSync().theme);
  const window = new BrowserWindow({
    ...placement(options.bounds),
    minWidth: 640,
    minHeight: 420,
    show: options.restart === undefined,
    backgroundColor: canvasColor(),
    ...FRAME.options(),
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Passed via argv so preload reads client-build facts synchronously at
      // boot.
      additionalArguments: [
        `${APP_VERSION_FLAG}${app.getVersion()}`,
        `${CLERK_PK_FLAG}${clerkPublishableKey()}`,
        `${ROUTE_FLAG}${route}`,
        ...FRAME.flags,
        ...(app.isPackaged ? [] : [DEV_BUILD_FLAG]),
        ...(startedForLab(process.argv, {
          packaged: app.isPackaged,
          debuggable: names.debuggable,
        })
          ? [LAB_FLAG]
          : []),
      ],
    },
  });
  // Hide the Windows menu bar while keeping its keyboard accelerators active.
  window.setMenuBarVisibility(false);
  const entry: Held = {
    window,
    id: window.webContents.id,
    route,
    bounds: window.getNormalBounds(),
    minimized: false,
    wanted: 0,
    widened: 0,
    shifted: 0,
    deepLink: null,
    dead: false,
  };
  held.push(entry);

  // Block popups and cross-URL navigation. Same-URL stays allowed for dev
  // reloads.
  const webContents = window.webContents;
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", (event, url) => {
    if (url !== webContents.getURL()) event.preventDefault();
  });
  // Apply saved zoom on every load. zoomFactor would reset to the initial
  // value.
  webContents.on("did-navigate", () => {
    webContents.setZoomLevel(
      clientSetting(readClientConfigSync(), "zoomLevel"),
    );
    widenWindow(entry.id, 0);
  });

  // Both dev and packaged modes use the custom scheme required by Clerk.
  void window.loadURL(rendererSchemeUrl());

  // Relay focus/blur manually because web focus events miss some Electron
  // transitions like Cmd-Tab.
  window.on("focus", () => {
    held.splice(held.indexOf(entry), 1);
    held.push(entry);
    broadcast(windowContract, "focused", undefined, webContents);
    noteWindowGainedFocus();
    noteMenuWindowFocused(entry.id);
  });
  window.on("blur", () => {
    broadcast(windowContract, "blurred", undefined, webContents);
    // Focus moving between our windows blurs the old one before focusing the
    // new one.
    setImmediate(() =>
      noteWindowFocused(BrowserWindow.getFocusedWindow() !== null),
    );
  });
  const place = () => {
    entry.bounds = window.getNormalBounds();
    entry.minimized = window.isMinimized();
    if (isTerminalsWindow(entry.route)) {
      terminalsSize = {
        width: entry.bounds.width,
        height: entry.bounds.height,
      };
    }
  };
  window.on("resize", place);
  window.on("move", place);
  window.on("minimize", place);
  window.on("restore", place);
  window.on("leave-full-screen", () => fitWidth(entry));
  window.on("unmaximize", () => fitWidth(entry));
  window.on("closed", () => {
    const at = held.indexOf(entry);
    if (at !== -1) held.splice(at, 1);
    if (held.length === 0) lastClosed = recordOf(entry);
    forgetWindowMenu(entry.id);
    for (const listener of closedListeners) listener(entry.id);
  });

  attachRenderProcessRecovery(window, {
    isShuttingDown,
    recreateWindow: () => {
      const minimized = !window.isDestroyed() && window.isMinimized();
      // Electron only supports app.isHidden() on macOS.
      const hidden = currentPlatform() === "darwin" && app.isHidden();
      create(entry.route, {
        bounds: ownBounds(entry),
        ...(hidden || minimized
          ? { restart: { visibility: { hidden }, minimized } }
          : {}),
      });
      if (!window.isDestroyed()) window.destroy();
    },
    onGiveUp: (sayIt) => {
      entry.dead = true;
      if (sayIt) showCrashGiveUpDialog();
    },
  });

  attachContextMenu(window);
  if (options.restart !== undefined) {
    applyRestartVisibility(
      window,
      options.restart.visibility,
      options.restart.minimized,
    );
  }
  return entry;
}

function showCrashGiveUpDialog(): void {
  dialog.showErrorBox(
    "Shigoto no Mori keeps crashing",
    "The window crashed several times in a row, so it was not reopened " +
      "to avoid a crash loop. Quit and relaunch the app. If it keeps " +
      "happening, restart your machine or reinstall.",
  );
}

export function noteMigrating(on: boolean): void {
  migrating = on;
}

export function openWindow(route: string): void {
  const last = frontmost();
  const from = last && ownBounds(last);
  const size = isTerminalsWindow(route) ? terminalsSize : null;
  create(
    route,
    from === undefined
      ? {}
      : {
          bounds: {
            ...from,
            ...size,
            x: from.x + CASCADE,
            y: from.y + CASCADE,
          },
        },
  );
}

// Half-steps within Chromium's 25% to 500% zoom range.
const MIN_ZOOM_LEVEL = -7.5;
const MAX_ZOOM_LEVEL = 8.5;

export function zoomTo(level: number): Promise<unknown> {
  const zoomLevel = Math.min(MAX_ZOOM_LEVEL, Math.max(MIN_ZOOM_LEVEL, level));
  for (const entry of held) {
    entry.window.webContents.setZoomLevel(zoomLevel);
    fitWidth(entry);
  }
  return updateClientConfig((config) =>
    clientSetting(config, "zoomLevel") === zoomLevel
      ? config
      : { ...config, zoomLevel: storedClientSetting("zoomLevel", zoomLevel) },
  );
}

export function forgetTerminalsSize(): void {
  terminalsSize = null;
}

export function openWindowsAtStart(options: {
  readonly restart: RestartVisibility | null;
  readonly isShuttingDown: () => boolean;
}): void {
  isShuttingDown = options.isShuttingDown;
  started = true;
  nativeTheme.on("updated", () => {
    for (const entry of held) {
      entry.window.setBackgroundColor(canvasColor());
      FRAME.recolor(entry.window);
    }
  });
  let remembered: readonly Remembered[] = [];
  try {
    remembered = readJsonOrNullSync(rememberedPath(), RememberedSchema) ?? [];
    terminalsSize = readJsonOrNullSync(terminalsSizePath(), SizeSchema);
  } catch (error) {
    log.warn(`[windows] could not read the windows: ${errorMessageOf(error)}`);
  }
  const restartOf = (minimized: boolean) =>
    options.restart === null
      ? {}
      : { restart: { visibility: options.restart, minimized } };
  if (remembered.length === 0) {
    create(HOME_ROUTE, restartOf(false));
  }
  for (const record of remembered) {
    create(record.route, {
      bounds: record.bounds,
      ...restartOf(record.minimized),
    });
  }
  if (launchLink !== null) {
    const route = launchLink;
    launchLink = null;
    openDeepLink(route);
  }
}

export function rememberWindows(): void {
  const records =
    held.length > 0
      ? held.filter((entry) => !entry.dead).map(recordOf)
      : lastClosed === null
        ? []
        : [lastClosed];
  try {
    atomicWriteJsonSync(rememberedPath(), records);
    atomicWriteJsonSync(terminalsSizePath(), terminalsSize);
  } catch (error) {
    log.warn(
      `[windows] could not remember the windows: ${errorMessageOf(error)}`,
    );
  }
}

export function reopenIfNone(): void {
  if (held.length > 0) return;
  const record = lastClosed;
  if (record === null) create(HOME_ROUTE);
  else create(record.route, { bounds: record.bounds });
}

function replaceDead(route: string): void {
  const dead = [...held];
  const last = dead.at(-1);
  create(route, last === undefined ? {} : { bounds: ownBounds(last) });
  for (const entry of dead) {
    if (!entry.window.isDestroyed()) entry.window.destroy();
  }
}

export function surfaceWindow(): void {
  const entry = frontmost();
  if (entry === undefined) {
    if (started) replaceDead(held.at(-1)?.route ?? HOME_ROUTE);
  } else {
    raise(entry);
  }
  // macOS ignores window focus alone when the app is in the background.
  app.focus({ steal: true });
}

export function openDeepLink(route: string): void {
  if (!started) {
    launchLink = route;
    return;
  }
  const entry = pageTaker();
  if (entry === undefined) {
    if (frontmost() === undefined) replaceDead(route);
    else openWindow(route);
  } else {
    entry.deepLink = route;
    broadcast(navContract, "deepLink", undefined, entry.window.webContents);
    raise(entry);
  }
  app.focus({ steal: true });
}

export function raisePageWindow(): WebContents | undefined {
  const entry = pageTaker();
  if (entry === undefined) return undefined;
  raise(entry);
  return entry.window.webContents;
}

export function takeDeepLink(windowId: number | undefined): string | null {
  const entry = find(windowId);
  if (entry === undefined) return null;
  const route = entry.deepLink;
  entry.deepLink = null;
  return route;
}

export function liveWindow(
  windowId: number,
): { readonly webContents: WebContents; readonly route: string } | undefined {
  const entry = find(windowId);
  if (entry === undefined || !hasPage(entry)) return undefined;
  return { webContents: entry.window.webContents, route: entry.route };
}

export function navigateWindow(windowId: number, route: string): void {
  const entry = find(windowId);
  if (entry === undefined || entry.window.isDestroyed()) return;
  entry.deepLink = route;
  broadcast(navContract, "deepLink", undefined, entry.window.webContents);
}

export function onWindowClosed(
  listener: (windowId: number) => void,
): () => void {
  closedListeners.add(listener);
  return () => closedListeners.delete(listener);
}

export function widenWindow(windowId: number | undefined, width: number): void {
  const entry = find(windowId);
  if (entry === undefined) return;
  entry.wanted = width;
  fitWidth(entry);
}

function fitWidth(entry: Held): void {
  const { window } = entry;
  if (window.isDestroyed()) return;
  const wanted = Math.round(entry.wanted * window.webContents.getZoomFactor());
  if (wanted === entry.widened) return;
  if (window.isFullScreen() || window.isMaximized()) return;
  const bounds = window.getBounds();
  const { workArea } = screen.getDisplayMatching(bounds);
  const [minWidth = 0] = window.getMinimumSize();
  const next = Math.max(
    minWidth,
    Math.min(bounds.width + wanted - entry.widened, workArea.width),
  );
  const grown = next - bounds.width;
  const x =
    grown > 0
      ? Math.max(
          workArea.x,
          Math.min(bounds.x, workArea.x + workArea.width - next),
        )
      : bounds.x + Math.min(entry.shifted, -grown);
  // When narrowing back to 0, any width clamped by minWidth becomes the user's.
  entry.widened = wanted === 0 ? 0 : entry.widened + grown;
  entry.shifted = wanted === 0 ? 0 : entry.shifted + bounds.x - x;
  if (grown !== 0) window.setBounds({ ...bounds, x, width: next });
}

export function noteShowing(windowId: number | undefined, route: string): void {
  const entry = find(windowId);
  if (entry !== undefined) entry.route = route;
}
