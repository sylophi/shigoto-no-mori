// The names are on-disk formats, frozen like the files they name. No
// imports, so plain `node` loads it in the build scripts.
export type Flavor = "prod" | "dev" | (string & {});

export type FlavorNames = {
  readonly appName: string;
  readonly userDataDir: string;
  // A dev run's bundle adds the worktree to it, so each checkout owns the
  // scheme in turn.
  readonly bundleId: string;
  // `<scheme>://app` is also the renderer's origin.
  readonly scheme: string;
  readonly dataDir: string;
  // Adopted in place while it still holds state.
  readonly legacyDataDir: string | null;
  // The Windows install's folder is named for it (forge.config.ts).
  readonly configDir: string;
  readonly pointer: string;
  // The pointer's pre-2.0 file name, read only when `pointer` is absent.
  readonly legacyPointer: string | null;
  // The terminal command, and the spelled-out one linked beside it,
  // which the shell hook's markers and fish drop-in are named for.
  readonly binaryName: string;
  readonly alias: string;
  readonly updates: boolean;
  // A test flavor's alone: one is never signed with the Developer ID,
  // which keeps a debugger off a signature's keychain access.
  readonly debuggable: boolean;
};

export const FLAVORS: Readonly<Record<"prod" | "dev", FlavorNames>> = {
  prod: {
    appName: "Shigoto no Mori",
    userDataDir: "Shigoto no Mori",
    bundleId: "com.sylophi.shigomori",
    scheme: "shigomori",
    dataDir: ".sm",
    legacyDataDir: "shigomori",
    configDir: "shigomori",
    pointer: "data-dir",
    legacyPointer: "root",
    binaryName: "sm",
    alias: "shigomori",
    updates: true,
    debuggable: false,
  },
  dev: {
    appName: "Shigoto no Mori (Dev)",
    userDataDir: "Shigoto no Mori (dev)",
    bundleId: "com.sylophi.shigomori.dev",
    scheme: "shigomori-dev",
    dataDir: ".smd",
    legacyDataDir: null,
    configDir: "shigomori-dev",
    pointer: "data-dir",
    legacyPointer: null,
    binaryName: "smd",
    alias: "shigomori-dev",
    updates: false,
    debuggable: false,
  },
};

const derive = (word: string): FlavorNames => ({
  appName: `Shigoto no Mori (${word})`,
  userDataDir: `Shigoto no Mori (${word})`,
  bundleId: `com.sylophi.shigomori.${word}`,
  scheme: `shigomori-${word}`,
  dataDir: `.sm${word}`,
  legacyDataDir: null,
  configDir: `shigomori-${word}`,
  pointer: "data-dir",
  legacyPointer: null,
  binaryName: `sm${word}`,
  alias: `shigomori-${word}`,
  updates: false,
  debuggable: true,
});

const OWN_NAMES = [
  "appName",
  "userDataDir",
  "bundleId",
  "scheme",
  "dataDir",
  "configDir",
  "binaryName",
  "alias",
] as const;

// Lowercase letters and digits, a letter first, not prod or dev, and no
// name of theirs between its derived ones (`d` would be dev's `.smd`).
export const isTestFlavor = (word: string) =>
  /^[a-z][a-z0-9]{0,11}$/.test(word) &&
  !(word in FLAVORS) &&
  Object.values(FLAVORS).every((row) =>
    OWN_NAMES.every(
      (key) => derive(word)[key].toLowerCase() !== row[key].toLowerCase(),
    ),
  );

const isBuild = (text: string): text is keyof typeof FLAVORS =>
  text === "prod" || text === "dev";

export const flavorNames = (flavor: Flavor): FlavorNames =>
  isBuild(flavor) ? FLAVORS[flavor] : derive(flavor);

export const isFlavor = (text: string): text is Flavor =>
  isBuild(text) || isTestFlavor(text);

export const APP_REPO_OWNER = "sylophi";
const APP_REPO_NAME = "shigoto-no-mori";
export const APP_REPO = `${APP_REPO_OWNER}/${APP_REPO_NAME}`;
