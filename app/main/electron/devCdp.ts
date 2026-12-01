// Uses an env var because electron-forge places app args after --, where
// Chromium stops parsing switches.
import { app } from "electron";
import { RELAUNCH_ENV } from "@shigomori/engine/relaunchEnv";
import { envSetting } from "@shared/config";
import { names } from "../flavor";

let opened: string | undefined;

export function enableDevCdpPort(): void {
  const port = envSetting(RELAUNCH_ENV.debugPort);
  if ((!app.isPackaged || names.debuggable) && port) {
    app.commandLine.appendSwitch("remote-debugging-port", port);
    opened = port;
  }
}

// Saved for relaunches because the login shell env rebuild drops the env var.
export const debugPortOpened = (): string | undefined => opened;
