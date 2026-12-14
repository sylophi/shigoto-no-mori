import { listenForReactGrab } from "@/lib/reactGrab";
import { installWebBridge } from "./ipc/register";
import { exposeToLab } from "@/lib/runtime/labHandle";
import { log } from "@shared/log";

listenForReactGrab();
const boot = import("./boot");
Promise.all([installWebBridge(), boot]).then(
  ([page, { bootWeb }]) => {
    if (import.meta.env.DEV) exposeToLab(page.api);
    bootWeb(page);
  },
  (error: unknown) => log.error("[boot] the page's bridge:", error),
);
