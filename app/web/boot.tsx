import { ClerkProvider } from "@clerk/react";
import { createBrowserHistory } from "@tanstack/react-router";
import { mountWindow, startApp } from "@/boot";
import { pageRoot } from "@/lib/themeRoot";
import type { RendererApi } from "@/lib/runtime/pageApi";

export function bootWeb({ api }: { api: RendererApi }): void {
  mountWindow(startApp({ api }), {
    element: pageRoot(),
    ClerkProvider,
    history: createBrowserHistory(),
  });
}
