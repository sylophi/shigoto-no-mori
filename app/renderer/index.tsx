import { listenForReactGrab } from "./lib/reactGrab";
import { ClerkProvider } from "@clerk/electron/react";
import { createMemoryHistory } from "@tanstack/react-router";
import { mountWindow, startApp } from "./boot";
import { disposeWithPage, startClient } from "./lib/runtime/client";
import type { RendererApi } from "./lib/runtime/pageApi";
import { pageRoot } from "./lib/themeRoot";
import { exposeToLab } from "./lib/runtime/labHandle";
import * as Desktop from "./lib/runtime/desktop";
import {
  mountStuckImport,
  stuckImport,
} from "./components/migration/StuckImport";

async function boot() {
  const bridge = window.electronBridge;
  if (bridge === undefined) throw new Error("the preload's bridge is missing");
  const { requestShellPort: _, route, isLab, sidebarSide, ...facts } = bridge;
  pageRoot().dataset["sidebarSide"] = sidebarSide;
  const client = await startClient(Desktop.layer(bridge));
  disposeWithPage(client);
  // A host stuck on the import can't open its store, so the window shows the
  // migration's page.
  const first = await Promise.race([
    client.api.run(client.api.window.hostAddress()),
    stuckImport(client.api).then((progress) => ({ progress })),
  ]);
  if ("progress" in first) {
    mountStuckImport(client.api, pageRoot(), first.progress);
    return;
  }
  const { deviceId } = first;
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
