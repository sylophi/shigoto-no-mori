import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RouterHistory } from "@tanstack/react-router";
import { RegistryContext } from "@effect/atom-react";
import { windowContract } from "@shigomori/contracts/modules/window";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { App } from "./App";
import {
  accountsLeftAtom,
  apiAtom,
  localDeviceIdAtom,
  hostSessionAtom,
  queryClientAtom,
} from "./lib/runtime/atoms";
import { ApiProvider, type RendererApi } from "./lib/runtime/pageApi";
import { AppToaster } from "./components/AppChrome";
import { UpdateNews } from "./components/UpdateNews";
import { ErrorDetailsHost } from "@shigomori/ui/primitives/inline-error.tsx";
import { OutsideProvider } from "@shigomori/ui/outside.tsx";
import { ThemeRootProvider } from "@shigomori/ui/root.tsx";
import {
  ClerkGate,
  type ClerkProviderComponent,
} from "./components/account/ClerkGate";
import { watchPortForwards } from "./hooks/remote/usePortForwards";
import { createAppQueryClient } from "./lib/queryClientOptions";
import { watchHost } from "./lib/hostWatch";
import {
  askAgainOnHostReturn,
  onHostReturn,
} from "./lib/runtime/hostAnswering";
import { followDeviceSettings } from "./hooks/config/useGlobalConfig";
import {
  type PeerFollower,
  startRemoteDeviceSync,
} from "./lib/remote/remoteDeviceSync";
import { startVillagerMoves } from "./lib/villagers/moves";
import { startAgentWatch } from "./lib/agentWatch";
import { remoteDeviceById } from "./lib/remote/devices";
import { startRemoteSweepRequests } from "./lib/remote/remoteSweep";
import { openExternalUrl, revealInFolder } from "./lib/openExternal";
import { documentFocused, onWindowFocus, setWindowFocused } from "./lib/focus";
import { startSharedSettingsSync } from "./lib/remote/sharedSettingsSync";
import { startThemeRotation } from "./lib/themeRotation";
import { toast } from "./lib/toast";
import { createAppRouter, type AppRouter } from "./router";
import { gitFetchingAtom } from "./hooks/git/useProjectGitFetching";
import {
  scriptRunsAtom,
  scriptRunsOf,
  watchScriptRuns,
} from "./hooks/scripts/scriptRuns";
import {
  stopReadsOfRemoved,
  worktreeLifecycleAtom,
} from "./hooks/worktrees/useWorktreeLifecycle";
import "./app.css";
import { pluralize } from "@shigomori/contracts/words";

// Loaded dynamically so font fetches do not block first paint.
import("@shigomori/ui/styles/fonts.css").catch(() => {});

export interface AppClient {
  api: RendererApi;
  registry: AtomRegistry.AtomRegistry;
  queryClient: QueryClient;
  paletteTurned: Promise<void>;
  page: AbortSignal;
}

export function startApp({ api }: { api: RendererApi }): AppClient {
  const queryClient = createAppQueryClient(
    (deviceId) => remoteDeviceById(registry, deviceId)?.label,
  );
  const registry = AtomRegistry.make({
    initialValues: [
      [apiAtom, api],
      [localDeviceIdAtom, api.deviceId],
      [queryClientAtom, queryClient],
    ],
  });
  // Aborted before registry.dispose() so listeners and trees stop touching the
  // registry first.
  const page = new AbortController();
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    page.abort();
    registry.dispose();
  });

  const peerLifecycles = new Map<string, () => void>();
  const peerAtoms: PeerFollower = {
    sessionLanded: (deviceId) => {
      registry.update(hostSessionAtom(deviceId), (count) => count + 1);
      if (!peerLifecycles.has(deviceId)) {
        const lifecycle = registry.mount(worktreeLifecycleAtom(deviceId));
        const fetching = registry.mount(gitFetchingAtom(deviceId));
        peerLifecycles.set(deviceId, () => {
          lifecycle();
          fetching();
        });
      }
    },
    accountLeft: () => {
      for (const unmount of peerLifecycles.values()) unmount();
      peerLifecycles.clear();
      registry.update(accountsLeftAtom, (count) => count + 1);
    },
  };

  followFocus(api, queryClient);
  if (api.isElectron) startLocalHost(api, queryClient, registry, page.signal);

  startRemoteDeviceSync({
    api,
    queryClient,
    registry,
    watchPeer: (deviceId, peer) => {
      const stopPushes = watchHost(queryClient, deviceId, peer);
      const stopSettings = followDeviceSettings(
        registry,
        queryClient,
        deviceId,
      );
      return () => {
        stopPushes();
        stopSettings();
      };
    },
    followers: [
      peerAtoms,
      startSharedSettingsSync(api),
      startRemoteSweepRequests(api, registry, page.signal),
    ],
    signal: page.signal,
  });

  startVillagerMoves(api, queryClient, registry, page.signal);

  startAgentWatch(api, registry, page.signal);
  page.signal.addEventListener("abort", stopReadsOfRemoved(queryClient));

  const paletteTurned = startThemeRotation(api, registry, page.signal);

  return { api, registry, queryClient, paletteTurned, page: page.signal };
}

export function mountWindow(
  { api, registry, queryClient, paletteTurned, page }: AppClient,
  {
    element,
    ClerkProvider,
    history,
    themeFromRoot = false,
  }: {
    element: HTMLElement;
    ClerkProvider: ClerkProviderComponent;
    history: RouterHistory;
    themeFromRoot?: boolean;
  },
): AppRouter {
  const router = createAppRouter(history, element, api.isElectron);

  const worktreeShown = () => {
    const params = router.state.matches.at(-1)?.params as
      | { deviceId?: string; worktreeId?: string }
      | undefined;
    return params?.worktreeId && params.deviceId
      ? { deviceId: params.deviceId, worktreeId: params.worktreeId }
      : null;
  };
  let shown = worktreeShown();
  router.subscribe("onResolved", () => {
    const next = worktreeShown();
    if (shown && shown.worktreeId !== next?.worktreeId) {
      scriptRunsOf(registry, shown.deviceId).markSeen(shown.worktreeId);
    }
    shown = next;
  });

  // Lets CSS pause infinite animations while unfocused to cut idle compositor
  // work.
  const syncFocusClass = (focused: boolean) =>
    element.classList.toggle("unfocused", !focused);
  syncFocusClass(documentFocused());
  onWindowFocus(syncFocusClass);

  const outside = {
    openUrl: (url: string, errorTitle?: string) =>
      openExternalUrl(api, url, errorTitle),
    revealInFolder: (path: string, errorTitle: string) =>
      revealInFolder(api, path, errorTitle),
  };

  void paletteTurned.then(() => {
    const root = createRoot(element);
    page.addEventListener("abort", () => root.unmount(), { once: true });
    root.render(
      <StrictMode>
        <ApiProvider api={api}>
          <RegistryContext value={registry}>
            <QueryClientProvider client={queryClient}>
              <ThemeRootProvider value={element}>
                <OutsideProvider value={outside}>
                  <ClerkGate Provider={ClerkProvider}>
                    <App router={router} themeFromRoot={themeFromRoot} />
                  </ClerkGate>
                  <AppToaster />
                  <UpdateNews />
                  <ErrorDetailsHost />
                </OutsideProvider>
              </ThemeRootProvider>
            </QueryClientProvider>
          </RegistryContext>
        </ApiProvider>
      </StrictMode>,
    );
  });

  return router;
}

function networkChanged(api: RendererApi): void {
  void api.run(api.window.networkChanged()).catch(() => undefined);
}

// Mounted at boot so local events and toasts fire even when no page is open.
function startLocalHost(
  api: RendererApi,
  queryClient: QueryClient,
  registry: AtomRegistry.AtomRegistry,
  signal: AbortSignal,
): void {
  watchHost(queryClient, api.deviceId, api);
  followDeviceSettings(registry, queryClient, api.deviceId);
  askAgainOnHostReturn(queryClient, signal);
  onHostReturn(() => {
    registry.update(hostSessionAtom(api.deviceId), (count) => count + 1);
  }, signal);
  registry.mount(scriptRunsAtom(api.deviceId));
  watchScriptRuns(registry, api.deviceId);
  registry.mount(worktreeLifecycleAtom(api.deviceId));
  registry.mount(gitFetchingAtom(api.deviceId));
  watchPortForwards(api, queryClient, signal);

  void api
    .run(api.scripts.orphanReport())
    .then(({ stopped }) => {
      if (stopped === 0) return;
      toast.warning(
        `Stopped ${pluralize(stopped, "script")} left running by a previous session`,
        {
          id: "orphan-scripts",
          description: "Shigoto no Mori closed while they were still running.",
        },
      );
    })
    .catch(() => undefined);

  window.addEventListener("online", () => networkChanged(api), { signal });
  window.addEventListener("offline", () => networkChanged(api), { signal });
}

// Electron misses window focus/blur on Cmd+Tab, so supplement DOM events with
// BrowserWindow IPC. React Query keeps its own visibility signal for retries
// and only takes focus refetches here.
function followFocus(api: RendererApi, queryClient: QueryClient): void {
  window.addEventListener("focus", () => setWindowFocused(true));
  window.addEventListener("blur", () => setWindowFocused(false));
  document.addEventListener("visibilitychange", () =>
    setWindowFocused(document.visibilityState === "visible"),
  );
  if (api.isElectron) {
    api.listen(api.pushes(windowContract, "focused"), () =>
      setWindowFocused(true),
    );
    api.listen(api.pushes(windowContract, "blurred"), () =>
      setWindowFocused(false),
    );
  }
  onWindowFocus((focused) => {
    if (focused) queryClient.getQueryCache().onFocus();
  });
}
