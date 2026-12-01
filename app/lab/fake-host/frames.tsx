// The marketing site's live frames: windows of the real app over the
// fixture world, all on one bridge and one client.
import { createMemoryHistory } from "@tanstack/react-router";
import { mountWindow, startApp } from "@/boot";
import { ClerkProvider } from "./clerkStub";
import { installFakeHostBridge } from "./bridge";

let started: ReturnType<typeof start> | undefined;

function start() {
  // Every visit starts on the sidebar's inbox, and with no last version, so a
  // fixture version that moved brings no update toast.
  localStorage.setItem(
    "sm.fakeHost.clientConfig",
    JSON.stringify({ sidebarView: "inbox" }),
  );
  localStorage.removeItem("shigomori.lastVersion");
  return startApp(installFakeHostBridge({ dev: false }));
}

export async function mountFrame(
  element: HTMLElement,
  route: string,
): Promise<void> {
  started ??= start();
  const client = started;
  element.replaceChildren();
  const router = mountWindow(client, {
    element,
    ClerkProvider,
    history: createMemoryHistory({ initialEntries: [route] }),
    themeFromRoot: true,
  });
  // The router takes the page to its top after each navigation, which a
  // window of its own never notices. A frame's page stays where it was.
  let pageScroll = 0;
  router.subscribe("onBeforeNavigate", () => {
    pageScroll = window.scrollY;
  });
  router.subscribe("onRendered", () => {
    window.scrollTo({ top: pageScroll, behavior: "instant" });
  });
}
