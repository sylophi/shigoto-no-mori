import { BrowserWindow, dialog } from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { BusyOperations } from "@shigomori/contracts/modules/session";
import { BUSY_COPY, type BusyAction, busyDetail } from "@shared/busy";
import { followBusy } from "../core/host/busyPrompt";
import { hostBusy, hostBusyAgain } from "../hostProcess";

function parentWindow(): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) return w;
  }
  return undefined;
}

export function confirmBusyAction(action: BusyAction): Promise<boolean> {
  const copy = BUSY_COPY[action];
  const words = (busy: BusyOperations) => busyDetail(busy, action);
  return followBusy({
    detail: async () => words(await Effect.runPromise(hostBusy(true))),
    again: async () =>
      Option.map(await Effect.runPromise(hostBusyAgain), words),
    show: async (detail, signal) => {
      const opts = {
        type: "warning" as const,
        buttons: ["Cancel", copy.proceed],
        defaultId: 0,
        cancelId: 0,
        message: copy.message,
        detail,
        signal,
      };
      const parent = parentWindow();
      const result = parent
        ? await dialog.showMessageBox(parent, opts)
        : await dialog.showMessageBox(opts);
      return result.response === 1;
    },
    every: 1000,
  });
}
