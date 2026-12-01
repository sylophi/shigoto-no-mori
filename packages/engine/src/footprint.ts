// Everything of a flavor's on the machine outside its bundle. The flavor's
// names key every path, so nothing of one build is another's.
import { readdirSync, rmdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { type Flavor, flavorNames } from "./flavor.ts";
import { byPlatform } from "./platform.ts";

export type FootprintPlace = {
  readonly home: string;
  readonly configHome: string;
  readonly dataHome: string;
  readonly stateHome: string;
  readonly appData: string;
  readonly binHome: string;
};

// Electron keeps a Windows app's logs in its userData.
export const appFolders = (
  flavor: Flavor,
  place: Pick<FootprintPlace, "home" | "dataHome" | "stateHome" | "appData">,
) => {
  const names = flavorNames(flavor);
  const library = join(place.home, "Library");
  return byPlatform({
    darwin: {
      userData: join(library, "Application Support", names.userDataDir),
      logs: join(library, "Logs", names.appName),
      preferences: join(library, "Preferences", `${names.bundleId}.plist`),
    },
    linux: {
      userData: join(place.dataHome, names.configDir),
      logs: join(place.stateHome, names.configDir),
      preferences: null,
    },
    win32: {
      userData: join(place.appData, names.userDataDir),
      logs: join(place.appData, names.userDataDir, "logs"),
      preferences: null,
    },
  });
};

export const DATA_DIR_LOCK = "data-dir.lock";

export type Footprint = {
  // Each deleted whole, but the config folder, which goes once empty: it
  // may hold the owner's own files.
  readonly paths: ReadonlyArray<{
    readonly id:
      | "data"
      | "userData"
      | "logs"
      | "dataDirLock"
      | "config"
      | "preferences"
      | "command"
      | "alias"
      | "fishHook";
    readonly path: string;
  }>;
};

export const footprint = (flavor: Flavor, place: FootprintPlace): Footprint => {
  const names = flavorNames(flavor);
  const own = appFolders(flavor, place);
  const config = join(place.configHome, names.configDir);
  return {
    paths: [
      // A pointer can move it: the one the pointer names is the
      // flavor's then, and the nuke reads it from the running build.
      { id: "data", path: join(place.home, names.dataDir) },
      { id: "userData", path: own.userData },
      { id: "logs", path: own.logs },
      // Shared by every process of the flavor, whatever its data dir.
      // Before the config folder, which goes once empty.
      { id: "dataDirLock", path: join(config, DATA_DIR_LOCK) },
      { id: "config", path: config },
      ...(own.preferences === null
        ? []
        : [{ id: "preferences" as const, path: own.preferences }]),
      {
        id: "command",
        path: join(place.binHome, names.binaryName),
      },
      { id: "alias", path: join(place.binHome, names.alias) },
      {
        id: "fishHook",
        path: join(place.configHome, "fish", "conf.d", `${names.alias}.fish`),
      },
    ],
  };
};

export const removeLeftovers = (
  flavor: Flavor,
  place: Omit<FootprintPlace, "binHome">,
  keepUserData: boolean,
) => {
  const left: { readonly path: string; readonly why: string }[] = [];
  for (const { id, path } of footprint(flavor, { ...place, binHome: "" })
    .paths) {
    if (id === "config") {
      try {
        if (readdirSync(path).length === 0) rmdirSync(path);
      } catch {}
    } else if (
      (id === "userData" && !keepUserData) ||
      id === "logs" ||
      id === "dataDirLock" ||
      id === "preferences"
    ) {
      try {
        rmSync(path, { recursive: true, force: true });
      } catch (error) {
        left.push({ path, why: errorMessageOf(error) });
      }
    }
  }
  return left;
};

// The files go on a second start, so the command starts it until it says
// `finished`.
export const NUKE_SWITCH = "sm-nuke";
export const NUKE_EXIT = {
  finished: 0,
  finishedWithLeft: 13,
  // The marker stays in the app's own folder, for the next start to finish.
  marked: 14,
  // The live half ran: start it again to delete the files.
  again: 10,
  againWithLeft: 11,
  running: 12,
} as const;
