import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { app, dialog, session, shell } from "electron";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import path from "node:path";
import { devProfileUserData } from "@shared/packaging/appName.mts";
import { flavor, names } from "./flavor";
import {
  createDesktopClerkBridge,
  serveRendererOverScheme,
} from "./electron/clerk";
import { appPlace } from "./electron/appPlace";
import { deepLinkRoute, deepLinkRouteIn } from "./electron/deepLink";
import { clerkPublishableKey } from "./electron/account";
import { setNotificationOpener } from "./electron/notifications";
import { resetSafeStorageItemOnce } from "./electron/keychain";
import { unmountedVolume } from "@shared/unmountedVolume";
import { finishPendingNuke } from "@shared/nuke";
import { openPastStuckNuke } from "./electron/nuke";
import { showInFileManager } from "./electron/fileManager";
import {
  finishHeadlessNuke,
  headless as headlessNuke,
  runHeadlessNuke,
} from "./electron/headlessNuke";
import { NUKE_EXIT } from "@shigomori/engine/footprint";
import { HARNESSES } from "@shigomori/engine/agentHooks";
import { asksForRemoteDebugging } from "./electron/debugSwitches";
import { enableDevCdpPort } from "./electron/devCdp";
import { captureConsoleToFile } from "./electron/logFile";
import { devProfileSuffix, initDevProfile } from "./electron/devProfile";
import { registerShellHandlers } from "./ipc/handlers";
import { buildAppMenu } from "./electron/menu";
import type { HostFailure } from "./hostProcess";
import { installShellPorts } from "./ipc/register";
import {
  dataDir,
  dataDirPointerRead,
  dataDirSource,
  initDataDir,
} from "@shared/paths";
import { applyUserShellEnv } from "@shared/shellEnv";
import { hostFailureWords } from "./hostFailureWords";
import * as Observability from "@shared/observability";
import * as Paths from "@shigomori/engine/Paths";
import * as Updater from "@shigomori/engine/Updater";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { writeTraceLine } from "./electron/logFile";
import * as ClerkTokenStorage from "./electron/clerkTokenStorage";
import * as NodeServices from "@shared/nodeServices";
import { childDefaults } from "@shigomori/engine/processes";
import * as ProcessTable from "@shigomori/engine/ProcessTable";
import { nativefsPath } from "@shared/packaging/bundledBinary.mts";
import { log } from "@shared/log";
import * as ShellLayer from "./shellLayer";
import * as ClientConfig from "./electron/clientConfig";
import { confirmBusyAction } from "./electron/busyPrompt";
import { isQuittingAfterFailedMove } from "./electron/moveFailed";
import { isRelaunching, relaunchApp } from "./electron/relaunch";
import { startedForLab } from "./argFlags";
import {
  rememberVisibilityAtShutdown,
  rememberVisibilityForRestart,
  takeRestartVisibility,
} from "./electron/restartVisibility";
import {
  closeWindows,
  openDeepLink,
  openWindowsAtStart,
  rememberWindows,
  reopenIfNone,
  surfaceWindow,
} from "./electron/windows";
import {
  installChildProcessLogging,
  installFatalRecovery,
  tryFatalRelaunch,
} from "./electron/liveness";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { isInstallingUpdate } from "./electron/updater";
import { takeUpdateEndpointOverrides } from "@shared/updater/endpoints";
import {
  byFamily,
  current as currentPlatform,
} from "@shigomori/engine/platform";
import { uppercasePath } from "@shigomori/engine/environment";
import { handledInstallHook, movedToVelopack } from "./electron/install";

if (
  byFamily({
    posix: () => false,
    windows: () => handledInstallHook() || movedToVelopack(),
  })()
) {
  process.exit(0);
}

uppercasePath();

if (
  app.isPackaged &&
  !names.debuggable &&
  asksForRemoteDebugging((name) => app.commandLine.hasSwitch(name))
) {
  process.exit(1);
}
enableDevCdpPort();

function devProfile(): string | null {
  try {
    return initDevProfile();
  } catch (error) {
    dialog.showErrorBox("Shigoto no Mori dev profile", errorMessageOf(error));
    app.exit(1);
    return null;
  }
}

// Per-flavor and per-profile userData isolates locks, tokens, credentials, and
// keychain items.
{
  const profile = devProfile();
  const userData = path.join(app.getPath("appData"), names.userDataDir);
  app.setPath(
    "userData",
    profile === null ? userData : devProfileUserData(userData, profile),
  );
  app.setName(`${names.appName}${devProfileSuffix()}`);
}

// Prevent dev Electron override from leaking into spawned child processes.
delete process.env.ELECTRON_OVERRIDE_DIST_PATH;
// Clear parent agent session env so spawned processes do not bind to the
// launcher's session.
for (const harness of HARNESSES) delete process.env[harness.sessionEnv];
takeUpdateEndpointOverrides();

let stuckNuke: readonly { readonly path: string; readonly why: string }[] = [];

// app.exit skips before-quit so a losing instance never prompts or reaps the
// live instance's scripts.
if (!app.requestSingleInstanceLock()) {
  app.exit(headlessNuke ? NUKE_EXIT.running : 0);
} else {
  // Run after acquiring the lock and before opening any files.
  const nuked = finishPendingNuke(app.getPath("userData"));
  if (nuked !== null && headlessNuke) finishHeadlessNuke(nuked.left);
  else if (nuked !== null && nuked.left.length > 0) stuckNuke = nuked.left;
}

// Must follow userData/name setup and any pending nuke cleanup.
captureConsoleToFile();

// Rebuild login shell env in parallel with Chromium startup, after the
// single-instance lock.
const shellEnvReady = app.isPackaged ? applyUserShellEnv() : Promise.resolve();

// Only Developer-ID-signed builds use the real keychain. Others use Chromium's
// mock keychain. Must run after the single-instance lock and before safeStorage
// consumers.
if (currentPlatform() === "darwin") {
  if (app.isPackaged && __SM_SIGNED_MAC_BUILD__) {
    resetSafeStorageItemOnce();
  } else {
    app.commandLine.appendSwitch("use-mock-keychain");
  }
}

// Vite caches ?v= modules for a year, so a restarted dev window would serve
// stale prebundled workspace packages.
if (!app.isPackaged) app.commandLine.appendSwitch("disable-http-cache");

// Must run after userData is set and before ready. Quit paths call app.exit(),
// so process teardown reclaims the bridge's IPC handlers.
createDesktopClerkBridge();

registerShellHandlers();
installShellPorts();

const runtime = ManagedRuntime.make(
  ShellLayer.layer(
    { failed: showHostFailure, hurried: isHurriedQuit },
    { loginItem: !headlessNuke },
  ).pipe(
    Layer.provideMerge(ClerkTokenStorage.layer(app.getPath("userData"))),
    Layer.provideMerge(
      Updater.layer(flavor).pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provideMerge(Paths.layer(flavor)),
      ),
    ),
    Layer.provideMerge(
      Observability.layer({ packaged: app.isPackaged, writeTraceLine }),
    ),
    Layer.provideMerge(ClientConfig.layer),
    Layer.provideMerge(ProcessTable.layer(nativefsPath(appPlace()))),
    Layer.provideMerge(childDefaults),
    Layer.provideMerge(NodeServices.layer),
  ),
);

function dataDirOrNone(): string {
  try {
    return dataDir();
  } catch {
    return "The data folder";
  }
}

function isHurriedQuit(): boolean {
  return isInstallingUpdate() || isRelaunching() || isQuittingAfterFailedMove();
}

function isShuttingDown(): boolean {
  return quitting || isHurriedQuit();
}

setNotificationOpener(openDeepLink);

app.on("second-instance", (_event, argv) => {
  const route = deepLinkRouteIn(argv);
  if (route === null) surfaceWindow();
  else openDeepLink(route);
});

{
  const route = deepLinkRouteIn(process.argv);
  if (route !== null) openDeepLink(route);
}

// Registered before ready so launch URLs are not dropped.
app.on("open-url", (event, url) => {
  const route = deepLinkRoute(url);
  if (route === null) return;
  event.preventDefault();
  openDeepLink(route);
});

if (
  startedForLab(process.argv, {
    packaged: app.isPackaged,
    debuggable: names.debuggable,
  })
) {
  process.on("SIGUSR2", () => relaunchApp());
}

app.on("ready", async () => {
  if (stuckNuke.length > 0 && !(await openPastStuckNuke(stuckNuke))) {
    app.exit(1);
    return;
  }
  // Deny all permissions by default because Clerk loads remote content.
  // Only allow clipboard-sanitized-write for copy buttons.
  session.defaultSession.setPermissionRequestHandler(
    (_contents, permission, callback) =>
      callback(permission === "clipboard-sanitized-write"),
  );
  // protocol.handle requires ready and must precede the first loadURL.
  serveRendererOverScheme(
    MAIN_WINDOW_VITE_DEV_SERVER_URL
      ? { devServerUrl: MAIN_WINDOW_VITE_DEV_SERVER_URL }
      : {
          rendererDir: path.join(
            __dirname,
            `../renderer/${MAIN_WINDOW_VITE_NAME}`,
          ),
        },
    clerkPublishableKey(),
  );
  await shellEnvReady;
  try {
    await initDataDir(flavor);
    const volume =
      dataDirSource() === "pointer" ? unmountedVolume(dataDir()) : null;
    if (volume !== null) {
      throw new Error(`${volume} isn't connected.`);
    }
  } catch (err) {
    let pointer: string | null = null;
    try {
      pointer = dataDirPointerRead();
    } catch {
      pointer = null;
    }
    const recovery =
      pointer !== null
        ? "If you moved the data folder to an external drive, reconnect " +
          "it and relaunch. To fall back to the default location, delete " +
          `the pointer file at ${pointer}.`
        : "Check the folder's permissions, or move it aside to start fresh.";
    const { response } = await dialog.showMessageBox({
      type: "error",
      message: "Shigoto no Mori can't access its data folder",
      detail:
        `${dataDirOrNone()} could not be created or accessed.\n\n${recovery}\n\n` +
        `${errorMessageOf(err)}`,
      buttons: pointer !== null ? [showInFileManager(), "Quit"] : ["Quit"],
      defaultId: 0,
      cancelId: pointer !== null ? 1 : 0,
    });
    if (pointer !== null && response === 0) shell.showItemInFolder(pointer);
    app.exit(1);
    return;
  }
  const graph = runtime.context();
  buildAppMenu();
  // Install before opening windows so early crashes are caught.
  installChildProcessLogging();
  installFatalRecovery({ isShuttingDown, rememberWindows });
  // Wait for saved theme before first window, unless the layer graph fails
  // first.
  await Promise.race([
    ClientConfig.clientConfigRead(),
    graph.then(
      () => undefined,
      () => undefined,
    ),
  ]);
  if (headlessNuke) {
    await graph.catch(() => undefined);
    await runHeadlessNuke();
    return;
  }
  openWindowsAtStart({ restart: takeRestartVisibility(), isShuttingDown });
  rememberVisibilityAtShutdown();
  await graph.catch((error: unknown) => {
    if (!quitting) log.error("[boot] the layer graph failed:", error);
  });
});

// Quit when the last window closes on macOS too.
app.on("window-all-closed", () => {
  if (!quitting) app.quit();
});

function showHostFailure(failure: HostFailure): void {
  log.error(
    "[host] could not start:",
    failure.store?.report ?? failure.message,
  );
  // Only relaunch on process crashes. A corrupt store will not recover on
  // restart.
  if (
    failure.store === null &&
    !isShuttingDown() &&
    tryFatalRelaunch(rememberWindows)
  ) {
    app.exit(1);
    return;
  }
  const { title, body } = hostFailureWords(failure, flavor);
  dialog.showErrorBox(title, body);
  process.exit(1);
}

// Second before-quit bypasses shutdown so a hung finalizer cannot trap quit.
let quitting = false;

app.on("before-quit", (event) => {
  if (quitting) return;
  event.preventDefault();
  // Skip busy prompts on updates and relaunches, even if one is already open.
  if (isHurriedQuit()) {
    quit();
    return;
  }
  if (askingToQuit) return;
  askingToQuit = true;
  void confirmBusyAction("quit")
    .catch((error: unknown) => {
      log.warn(
        `[quit] the busy check or its prompt failed: ${errorMessageOf(error)}`,
      );
      return true;
    })
    .then((proceed) => {
      askingToQuit = false;
      if (quitting) return;
      if (proceed) {
        quit();
        return;
      }
      // Closing the last window triggers window-all-closed before before-quit,
      // so the window is already gone if the user cancels. Reopen it so the app
      // is not headless.
      reopenIfNone();
    });
});

let askingToQuit = false;

// Exceeds the host's 15 s quit deadline so its own watchdog fires first.
const QUIT_CLOSE_DEADLINE = "20 seconds";

function quit(): void {
  quitting = true;
  const hurried = isHurriedQuit();
  rememberWindows();
  if (hurried) rememberVisibilityForRestart();
  // Gone before the host stops, so no window shows it going away.
  closeWindows();
  // Scopes close uninterruptibly, so fork disposal to bound the wait.
  void Effect.runPromise(
    Effect.forkDetach(runtime.disposeEffect).pipe(
      Effect.flatMap((closing) =>
        Fiber.join(closing).pipe(
          Effect.timeoutOrElse({
            duration: QUIT_CLOSE_DEADLINE,
            orElse: () =>
              Effect.sync(() =>
                log.error("[quit] the graph did not close in time, exiting"),
              ),
          }),
        ),
      ),
    ),
  )
    .catch((error: unknown) => {
      log.error("[quit] a finalizer failed:", error);
    })
    .finally(() => app.exit(0));
}
