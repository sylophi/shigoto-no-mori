import { ClerkProvider } from "@clerk/electron/react";
import { createMemoryHistory } from "@tanstack/react-router";
import { mountWindow, startApp } from "@/boot";
import { pageRoot } from "@/lib/themeRoot";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { poseToday } from "@shigomori/ui/hooks/useToday.ts";

const today = new URLSearchParams(location.search)
  .get("today")
  ?.match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/);
if (today) {
  const year = today[1] ? Number(today[1]) : new Date().getFullYear();
  poseToday(new Date(year, Number(today[2]) - 1, Number(today[3]), 12));
}

export function bootFakeHost({ api }: { api: RendererApi }): void {
  const router = mountWindow(startApp({ api }), {
    element: pageRoot(),
    ClerkProvider,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });

  if (window.fakeHost === undefined) {
    throw new Error("[fake-host] boot.tsx ran before the bridge was installed");
  }
  window.fakeHost.navigate = (to: string) => router.navigate({ to });

  // Deferred a tick so the router mounts on "/" first, as a real navigation.
  const posedRoute = new URLSearchParams(location.search).get("to");
  if (posedRoute !== null) {
    setTimeout(() => void router.navigate({ to: posedRoute }), 50);
  }
}
