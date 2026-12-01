import { BrowserWindow, Notification } from "electron";

let open: (route: string) => void = () => {};

export function setNotificationOpener(opener: (route: string) => void): void {
  open = opener;
}

// Hold references until clicked or closed so GC does not drop click handlers in
// Notification Center.
const live = new Map<
  string,
  { readonly notification: Notification; readonly at: number }
>();
const SAME_NOTICE_MS = 5_000;

export function showNotification(input: {
  title: string;
  body: string;
  route: string;
}): void {
  if (!Notification.isSupported()) return;
  if (BrowserWindow.getFocusedWindow() !== null) return;
  // Deduplicate notices sent by multiple open windows for the same event.
  const shown = live.get(input.route);
  if (
    shown !== undefined &&
    shown.notification.title === input.title &&
    shown.notification.body === input.body &&
    performance.now() - shown.at < SAME_NOTICE_MS
  ) {
    return;
  }
  shown?.notification.close();
  const notification = new Notification({
    title: input.title,
    body: input.body,
  });
  const forget = () => {
    if (live.get(input.route)?.notification === notification) {
      live.delete(input.route);
    }
  };
  live.set(input.route, { notification, at: performance.now() });
  notification.on("click", () => {
    forget();
    open(input.route);
  });
  notification.on("close", forget);
  notification.show();
}
