import * as Effect from "effect/Effect";
import { windowContract } from "@shigomori/contracts/modules/window";
import type { Handlers } from "@shigomori/contracts/types";
import type { HandlerContext } from "@shared/ipc/transport";
import { applyThemeSource } from "../../electron/clientConfig";
import { showNotification } from "../../electron/notifications";
import { nukeShell } from "../../electron/nuke";
import { relaunchApp } from "../../electron/relaunch";
import {
  forgetTerminalsSize,
  noteShowing,
  openWindow,
  widenWindow,
  zoomTo,
} from "../../electron/windows";
import { host, hostAddress } from "../../hostProcess";

export const windowHandlers: Handlers<typeof windowContract, HandlerContext> = {
  previewTheme: ({ theme }) => {
    applyThemeSource(theme);
  },

  relaunch: () => {
    relaunchApp();
  },

  notify: (input) => {
    showNotification(input);
  },

  hostAddress: () => hostAddress(),

  open: ({ route }) => {
    openWindow(route);
  },

  resetLayout: async () => {
    forgetTerminalsSize();
    await zoomTo(0);
  },

  widen: ({ width }, { windowId }) => {
    widenWindow(windowId, width);
  },

  showing: ({ route }, { windowId }) => {
    noteShowing(windowId, route);
  },

  networkChanged: () => {
    Effect.runFork(Effect.ignore(host().wake()));
  },

  nuke: () => nukeShell(),
};
