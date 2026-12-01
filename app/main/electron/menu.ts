import { menuAccelerators, resolveKeymap } from "@shigomori/ui/lib/keymap.ts";
import { readClientConfigSync } from "./clientConfig";
import { current as currentPlatform } from "@shigomori/engine/platform";
import {
  app,
  Menu,
  type MenuItemConstructorOptions,
  type BrowserWindow,
} from "electron";
import type { ContractModule } from "@shigomori/contracts/contract";
import { navContract } from "@shigomori/contracts/modules/nav";
import {
  askAboutTheApp,
  type GuideChoices,
  guideChoicesKey,
} from "@shigomori/contracts/modules/guide";
import type { PushKeys, PushProducerPayload } from "@shigomori/contracts/types";
import type { LaunchToolMenuEntry } from "@shigomori/contracts/schemas";
import { broadcast } from "../ipc/register";
import { openWindow, raisePageWindow, zoomTo } from "./windows";

const MAX_LAUNCH_TOOL_SHORTCUTS = 9;

type LaunchTools = {
  readonly enabled: boolean;
  readonly entries: readonly LaunchToolMenuEntry[];
};
const NO_LAUNCH_TOOLS: LaunchTools = { enabled: false, entries: [] };
const launchToolsByWindow = new Map<number, LaunchTools>();
let focusedWindowId: number | null = null;

function shownLaunchTools(): LaunchTools {
  return focusedWindowId === null
    ? NO_LAUNCH_TOOLS
    : (launchToolsByWindow.get(focusedWindowId) ?? NO_LAUNCH_TOOLS);
}

type Chords = Readonly<Record<string, string>>;
const chordsByWindow = new Map<number, Chords>();

function shownChords(): Chords {
  return (
    (focusedWindowId === null
      ? undefined
      : chordsByWindow.get(focusedWindowId)) ??
    menuAccelerators(
      resolveKeymap(readClientConfigSync().keybindings, {
        mac: currentPlatform() === "darwin",
        desktop: true,
      }),
    )
  );
}

const guideChoicesByWindow = new Map<number, GuideChoices>();
const NO_GUIDES: GuideChoices = { harnesses: [], terminals: [] };

function shownGuideChoices(): GuideChoices {
  return (
    (focusedWindowId === null
      ? undefined
      : guideChoicesByWindow.get(focusedWindowId)) ?? NO_GUIDES
  );
}

function sameChords(a: Chords, b: Chords): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
}

function entriesEqual(
  a: readonly LaunchToolMenuEntry[],
  b: readonly LaunchToolMenuEntry[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (entry, i) => entry.id === b[i]?.id && entry.label === b[i]?.label,
  );
}

function sameLaunchTools(a: LaunchTools, b: LaunchTools): boolean {
  return a.enabled === b.enabled && entriesEqual(a.entries, b.entries);
}

function showing(change: () => void): void {
  const tools = shownLaunchTools();
  const chords = shownChords();
  const guides = shownGuideChoices();
  change();
  if (
    !sameLaunchTools(tools, shownLaunchTools()) ||
    !sameChords(chords, shownChords()) ||
    guideChoicesKey(guides) !== guideChoicesKey(shownGuideChoices())
  ) {
    buildAppMenu();
  }
}

export function setLaunchToolsEnabled(
  windowId: number,
  enabled: boolean,
  entries?: readonly LaunchToolMenuEntry[],
): void {
  // Omitting entries keeps the previous list so unmount cleanups can disable
  // items without clearing them.
  const current = launchToolsByWindow.get(windowId) ?? NO_LAUNCH_TOOLS;
  showing(() =>
    launchToolsByWindow.set(windowId, {
      enabled,
      entries: entries
        ? entries.slice(0, MAX_LAUNCH_TOOL_SHORTCUTS)
        : current.entries,
    }),
  );
}

export function setChords(windowId: number, chords: Chords): void {
  showing(() => chordsByWindow.set(windowId, chords));
}

export function setGuideChoices(windowId: number, choices: GuideChoices): void {
  showing(() => guideChoicesByWindow.set(windowId, choices));
}

export function noteMenuWindowFocused(windowId: number): void {
  showing(() => {
    focusedWindowId = windowId;
  });
}

export function forgetWindowMenu(windowId: number): void {
  showing(() => {
    launchToolsByWindow.delete(windowId);
    chordsByWindow.delete(windowId);
    guideChoicesByWindow.delete(windowId);
    if (focusedWindowId === windowId) focusedWindowId = null;
  });
}

function guideItems({
  harnesses,
  terminals,
}: GuideChoices): MenuItemConstructorOptions[] {
  return harnesses.map((harness) => ({
    label: askAboutTheApp(harness),
    ...(terminals.length === 0
      ? { click: clickBroadcast(navContract, "showAround", { harness }) }
      : {
          submenu: terminals.map(({ id, label }) => ({
            label,
            click: clickBroadcast(navContract, "showAround", {
              harness,
              terminal: id,
            }),
          })),
        }),
  }));
}

// Electron types focusedWindow as BaseWindow, but all app windows are
// BrowserWindows.
function clickBroadcast<M extends ContractModule, K extends PushKeys<M>>(
  module: M,
  key: K,
  payload: PushProducerPayload<M, K>,
): MenuItemConstructorOptions["click"] {
  return (_item, focusedWindow) => {
    const wc = (focusedWindow as BrowserWindow | undefined)?.webContents;
    if (wc) broadcast(module, key, payload, wc);
  };
}

function pageBroadcast<M extends ContractModule, K extends PushKeys<M>>(
  module: M,
  key: K,
  payload: PushProducerPayload<M, K>,
): MenuItemConstructorOptions["click"] {
  return () => {
    const wc = raisePageWindow();
    if (wc) broadcast(module, key, payload, wc);
  };
}

function launchToolMenuItems(): MenuItemConstructorOptions[] {
  const { enabled, entries } = shownLaunchTools();
  const chords = shownChords();
  if (entries.length === 0) return [];
  return [
    { type: "separator" },
    ...entries.map((entry, i): MenuItemConstructorOptions => ({
      label: entry.label,
      accelerator: chords[`launchTool${i + 1}`],
      enabled,
      click: clickBroadcast(navContract, "launchById", entry.id),
    })),
  ];
}

const zoomBy =
  (step: number): MenuItemConstructorOptions["click"] =>
  (_item, focusedWindow) => {
    const wc = (focusedWindow as BrowserWindow | undefined)?.webContents;
    if (wc) void zoomTo(wc.getZoomLevel() + step);
  };

// macOS adds Enter Full Screen automatically.
function viewMenu(mac: boolean): MenuItemConstructorOptions {
  return {
    label: "View",
    submenu: [
      { role: "reload" },
      { role: "forceReload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      {
        label: "Actual Size",
        accelerator: "CmdOrCtrl+0",
        click: () => void zoomTo(0),
      },
      { label: "Zoom In", accelerator: "CmdOrCtrl+=", click: zoomBy(0.5) },
      // Hidden duplicate so Cmd+Shift+= (Cmd++) also triggers Zoom In.
      {
        label: "Zoom In",
        accelerator: "CmdOrCtrl+Plus",
        click: zoomBy(0.5),
        visible: false,
      },
      { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: zoomBy(-0.5) },
      ...(mac
        ? []
        : [
            { type: "separator" } as const,
            { role: "togglefullscreen" } as const,
          ]),
    ],
  };
}

export function buildAppMenu(): void {
  const chords = shownChords();
  const mac = currentPlatform() === "darwin";
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        {
          label: "Settings…",
          accelerator: chords.settings,
          click: pageBroadcast(navContract, "openSettings", undefined),
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          label: "New Window",
          accelerator: chords.newWindow,
          click: () => openWindow("/"),
        },
        { type: "separator" },
        {
          label: "Add Project…",
          accelerator: chords.addProject,
          click: pageBroadcast(navContract, "addProject", undefined),
        },
        ...launchToolMenuItems(),
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    viewMenu(mac),
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        ...(mac ? [{ role: "zoom" } as const] : []),
        {
          label: "Close",
          accelerator: chords.closeWindow,
          click: (_item, focusedWindow) => focusedWindow?.close(),
        },
        { type: "separator" },
        { role: "front" },
      ],
    },
    {
      role: "help",
      submenu: guideItems(shownGuideChoices()),
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
