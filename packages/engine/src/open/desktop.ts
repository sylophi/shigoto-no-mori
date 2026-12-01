import type { TerminalId } from "@shigomori/contracts/schemas/launchers";
import type * as Effect from "effect/Effect";
import type * as Path from "effect/Path";
import type { CatalogApp } from "../Launchers.ts";
import { byPlatform } from "../platform.ts";
import type {
  AppNotOpened,
  LaunchFailed,
  NoAppWindow,
  NoWindowsApp,
} from "./documents.ts";
import { macLaunchers, makeLaunchServices } from "./launchServices.ts";
import { makeWindowsShell, windowsLaunchers } from "./windowsShell.ts";
import { linuxLaunchers, makeXdg } from "./xdg.ts";

export type Desktop = {
  // In the app at `found`, or in a copy the desktop knows by the same name.
  readonly openApp: (
    label: string,
    found: string,
    target: string,
  ) => Effect.Effect<void, LaunchFailed>;
  readonly startApp: (
    label: string,
    found: string,
    args: ReadonlyArray<string>,
  ) => Effect.Effect<void, LaunchFailed>;
  // A runnable file opens as text rather than runs.
  readonly openFile: (
    label: string,
    file: string,
    runnable: boolean,
  ) => Effect.Effect<void, LaunchFailed>;
  readonly inTerminalApp: (
    label: string,
    command: string,
    folder: string,
    chosen: string,
    installed: (
      id: string,
    ) => Effect.Effect<{ readonly label: string } | undefined>,
  ) => Effect.Effect<void, LaunchFailed>;
  readonly terminal: Effect.Effect<"app" | TerminalId>;
  readonly openOwnApp: Effect.Effect<
    void,
    AppNotOpened | NoAppWindow | NoWindowsApp
  >;
};

// FILE_MANAGER, as a place, is the desktop's own file manager.
export type LauncherTable = {
  readonly placesOf: (app: CatalogApp) => ReadonlyArray<string>;
  readonly lookIn:
    | "PATH"
    | ((path: Path.Path, home: string) => ReadonlyArray<string>);
  readonly fileManager: boolean;
};

export const thisDesktop = () =>
  byPlatform({
    darwin: { make: makeLaunchServices, launchers: macLaunchers },
    linux: { make: makeXdg, launchers: linuxLaunchers },
    win32: { make: makeWindowsShell, launchers: windowsLaunchers },
  });
