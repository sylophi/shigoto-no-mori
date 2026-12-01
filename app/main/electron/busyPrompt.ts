import { BrowserWindow, dialog } from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { BusyOperations } from "@shigomori/contracts/modules/session";
import { BUSY_COPY, type BusyAction, busyDetail } from "@shared/busy";
import { hostBusy, hostBusyAgain } from "../hostProcess";

const POLL_MS = 1000;

function parentWindow(): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) return w;
  }
  return undefined;
}

export async function confirmBusyAction(action: BusyAction): Promise<boolean> {
  const detail = busyDetail(await Effect.runPromise(hostBusy(true)), action);
  return detail === null ? true : ask(action, detail);
}

async function show(
  action: BusyAction,
  detail: string,
  signal: AbortSignal,
): Promise<boolean> {
  const copy = BUSY_COPY[action];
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
}

// Require two consecutive idle reads so a shell loop between commands does not
// dismiss the prompt.
async function ask(action: BusyAction, shown: string): Promise<boolean> {
  const changed = new AbortController();
  let next: string | null = shown;
  let answered = false;
  let idleOnce = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const poll = () => {
    timer = setTimeout(() => {
      void Effect.runPromise(hostBusyAgain)
        .then(Option.map((busy: BusyOperations) => busyDetail(busy, action)))
        .catch(() => Option.none<string | null>())
        .then((now) => {
          if (answered) return;
          if (Option.isNone(now)) return poll();
          if (now.value === null && !idleOnce) {
            idleOnce = true;
            return poll();
          }
          idleOnce = false;
          if (now.value === shown) return poll();
          next = now.value;
          changed.abort();
        });
    }, POLL_MS);
  };
  poll();
  let proceed: boolean;
  try {
    proceed = await show(action, shown, changed.signal);
  } finally {
    answered = true;
    clearTimeout(timer);
  }
  if (!changed.signal.aborted) return proceed;
  return next === null ? true : ask(action, next);
}
