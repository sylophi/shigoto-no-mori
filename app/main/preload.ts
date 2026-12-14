import { contextBridge, ipcRenderer, webUtils } from "electron";
import { exposeClerkBridge } from "@clerk/electron/preload";
import {
  APP_VERSION_FLAG,
  CLERK_PK_FLAG,
  DEV_BUILD_FLAG,
  LAB_FLAG,
  optionalArgFlag,
  requireArgFlag,
  ROUTE_FLAG,
  SIDEBAR_RIGHT_FLAG,
} from "./argFlags";
import { SHELL_PORT_CHANNEL } from "@shared/ipc/channels";
import { current as currentPlatform } from "@shigomori/engine/platform";

exposeClerkBridge();

const bridge = {
  appVersion: requireArgFlag(APP_VERSION_FLAG),
  clerkPublishableKey: optionalArgFlag(CLERK_PK_FLAG),
  route: requireArgFlag(ROUTE_FLAG),
  isDev: process.argv.includes(DEV_BUILD_FLAG),
  // Windows on Arm is untested.
  isExperimental: currentPlatform() === "win32" && process.arch === "arm64",
  isLab: process.argv.includes(LAB_FLAG),
  sidebarSide: process.argv.includes(SIDEBAR_RIGHT_FLAG) ? "right" : "left",
  // Widened past as const so the shared RendererApi type accepts the web
  // bridge's false.
  isElectron: true as boolean,
  platform: currentPlatform() as string,
  pathOfFile: ((file: File) => webUtils.getPathForFile(file)) as
    | ((file: File) => string)
    | undefined,
  // Relays the MessagePort via postMessage because contextBridge cannot
  // transfer ports.
  requestShellPort: () => {
    ipcRenderer.once(SHELL_PORT_CHANNEL, (event) => {
      window.postMessage(SHELL_PORT_CHANNEL, "*", [...event.ports]);
    });
    ipcRenderer.send(SHELL_PORT_CHANNEL);
  },
} as const;

export type ElectronBridge = typeof bridge;

contextBridge.exposeInMainWorld("electronBridge", bridge);
