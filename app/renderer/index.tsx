import { listenForReactGrab } from "./lib/reactGrab";
import { ClerkProvider } from "@clerk/electron/react";
import { createMemoryHistory } from "@tanstack/react-router";
import { mountWindow, startApp } from "./boot";
import { disposeWithPage, startClient } from "./lib/runtime/client";
import type { RendererApi } from "./lib/runtime/pageApi";
import { pageRoot } from "./lib/themeRoot";
import { exposeToLab } from "./lib/runtime/labHandle";
import * as Desktop from "./lib/runtime/desktop";

async function boot() {
  const bridge = window.electronBridge;
  if (bridge === undefined) throw new Error("the preload's bridge is missing");
  const { requestShellPort: _, route, isLab, sidebarSide, ...facts } = bridge;
  pageRoot().dataset["sidebarSide"] = sidebarSide;
  const client = await startClient(Desktop.layer(bridge));
  disposeWithPage(client);
  const { deviceId } = await client.api.run(client.api.window.hostAddress());
  const api: RendererApi = { ...facts, deviceId, ...client.api };
  if (facts.isDev || isLab) exposeToLab(api);
  const router = mountWindow(startApp({ api }), {
    element: pageRoot(),
    ClerkProvider,
    history: createMemoryHistory({ initialEntries: [route] }),
  });
  // A quit reopens the window on the page it showed.
  router.subscribe("onResolved", ({ toLocation }) => {
    void api.run(api.window.showing({ route: toLocation.href }));
  });
}

listenForReactGrab();
void boot();
