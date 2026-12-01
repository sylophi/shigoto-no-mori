import type { ForgeConfig } from "@electron-forge/shared-types";
import { MakerDMG } from "@electron-forge/maker-dmg";
import { MakerZIP } from "@electron-forge/maker-zip";
import { VitePlugin } from "@electron-forge/plugin-vite";
import { FusesPlugin } from "@electron-forge/plugin-fuses";
import { FuseV1Options, FuseVersion } from "@electron/fuses";
import { spawnSync } from "node:child_process";
import { accessSync, constants as fsConstants } from "node:fs";
import path from "node:path";
import { config as loadEnv } from "dotenv";
import { CLI_DIST_DIR, cliBinaryName } from "./shared/packaging/cliDist.mts";
import { version } from "./package.json";
import { APP_REPO_OWNER, flavorNames } from "@shigomori/engine/flavor";
import { programFile } from "@shigomori/engine/executables";
import { byFamily } from "@shigomori/engine/platform";
import { buildFlavor } from "./shared/packaging/buildFlavor.mts";
import {
  CLOUDFLARED_BINARY_NAME,
  CLOUDFLARED_DIST_DIR,
} from "./shared/packaging/cloudflaredDist.mts";
import {
  CLI_LAUNCHER_BINARY_NAME,
  CLI_LAUNCHER_DIST_DIR,
  FILE_SYNC_BINARY_NAME,
  FILE_SYNC_DIST_DIR,
  NATIVEFS_BINARY_NAME,
  NATIVEFS_DIST_DIR,
} from "./shared/packaging/goHelpersDist.mts";
import {
  APPLE_EVENTS_USAGE_DESCRIPTION,
  LOCAL_NETWORK_USAGE_DESCRIPTION,
  NETWORK_VOLUMES_USAGE_DESCRIPTION,
  REMOVABLE_VOLUMES_USAGE_DESCRIPTION,
} from "./shared/packaging/infoPlist.mts";
import { macSigningIdentity } from "./shared/packaging/macSigning.mts";
import { rendererSchemeName } from "./shared/packaging/rendererScheme.mts";
import {
  NODE_PTY_ADDON,
  NODE_PTY_CONPTY_ADDON,
  NODE_PTY_SPAWN_HELPER,
  nodePtyPrebuildDir,
} from "./shared/packaging/nodePty.mts";
import {
  DMG_APP_ICON,
  DMG_APPS_ICON,
  DMG_ICON_SIZE,
  DMG_WINDOW,
  dmgBackgroundFor,
} from "./shared/packaging/dmgLayout.mts";
import { runScript } from "./scripts/lib/runScript.mts";

// Keep app/.env out of process.env so dev terminals and scripts don't inherit
// signing credentials.
const env = { ...process.env };
loadEnv({ processEnv: env });

const flavor = buildFlavor(env);
const names = flavorNames(flavor);

const osxNotarizeConfig = env.APPLE_NOTARY_KEYCHAIN_PROFILE
  ? {
      keychainProfile: env.APPLE_NOTARY_KEYCHAIN_PROFILE,
    }
  : env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID
    ? {
        appleId: env.APPLE_ID,
        appleIdPassword: env.APPLE_APP_SPECIFIC_PASSWORD,
        teamId: env.APPLE_TEAM_ID,
      }
    : undefined;

// Must match __SM_SIGNED_MAC_BUILD__ in vite.node.config.ts.
const signingIdentity = macSigningIdentity(env);
const shouldSignMac = signingIdentity !== null;
if (shouldSignMac && names.debuggable) {
  throw new Error(
    `The ${flavor} flavor takes a debugger, so it is never signed with a Developer ID: unset APPLE_SIGNING_IDENTITY.`,
  );
}
const shouldNotarizeMac = shouldSignMac && Boolean(osxNotarizeConfig);

// macos-alias asserts volume names are <= 27 bytes for .DS_Store instead of
// truncating.
const DMG_VOLUME_NAME_MAX = 27;
const dmgVolumeName =
  [`${names.appName} v${version}`, `Shigomori v${version}`].find(
    (name) => name.length <= DMG_VOLUME_NAME_MAX,
  ) ?? `v${version}`.slice(0, DMG_VOLUME_NAME_MAX);

const osPackage = byFamily({
  posix: {
    cliLauncher: false,
    ptyPrebuilds: "darwin-.*",
    ptyFiles: [NODE_PTY_ADDON, NODE_PTY_SPAWN_HELPER],
  },
  windows: {
    cliLauncher: true,
    ptyPrebuilds: "win32-[^/]+(/conpty\\.node)?",
    ptyFiles: [NODE_PTY_CONPTY_ADDON],
  },
});

// node-pty loads its native addon and spawn-helper by path, so keep them
// unbundled. Parent directories must match too so the packager visits their
// children.
const NODE_PTY_SHIPPED = new RegExp(
  `^/node_modules(/node-pty(/(package\\.json|lib(/.*)?|prebuilds(/${osPackage.ptyPrebuilds})?))?)?$`,
);
const packagerIgnore = (file: string): boolean => {
  if (!file) return false;
  if (file.startsWith("/.vite")) return false;
  return !NODE_PTY_SHIPPED.test(file);
};

// Adds Apple Events entitlement so osascript can open external terminals under
// hardened runtime.
const MAC_ENTITLEMENTS = path.join(
  import.meta.dirname,
  "assets",
  "entitlements.mac.plist",
);

const config: ForgeConfig = {
  packagerConfig: {
    // Native addon and spawn-helper must be unpacked to load by path.
    asar: { unpack: "**/node_modules/node-pty/**" },
    ignore: packagerIgnore,
    icon: "assets/icon",
    name: names.appName,
    appBundleId: names.bundleId,
    appCopyright: "© 2026 sylophi",
    win32metadata: { CompanyName: APP_REPO_OWNER },
    // Dev sign-in uses a separate worktree bundle, so verify changes on a
    // packaged build.
    protocols: [{ name: names.appName, schemes: [rendererSchemeName(flavor)] }],
    extraResource: [
      "resources/licenses",
      `${CLI_DIST_DIR}/${programFile(cliBinaryName(flavor))}`,
      `${CLOUDFLARED_DIST_DIR}/${programFile(CLOUDFLARED_BINARY_NAME)}`,
      `${FILE_SYNC_DIST_DIR}/${programFile(FILE_SYNC_BINARY_NAME)}`,
      `${NATIVEFS_DIST_DIR}/${programFile(NATIVEFS_BINARY_NAME)}`,
      ...(osPackage.cliLauncher
        ? [`${CLI_LAUNCHER_DIST_DIR}/${programFile(CLI_LAUNCHER_BINARY_NAME)}`]
        : []),
    ],
    extendInfo: {
      NSLocalNetworkUsageDescription: LOCAL_NETWORK_USAGE_DESCRIPTION,
      NSAppleEventsUsageDescription: APPLE_EVENTS_USAGE_DESCRIPTION,
      NSRemovableVolumesUsageDescription: REMOVABLE_VOLUMES_USAGE_DESCRIPTION,
      NSNetworkVolumesUsageDescription: NETWORK_VOLUMES_USAGE_DESCRIPTION,
    },
    ...(shouldSignMac
      ? {
          osxSign: {
            identity: signingIdentity,
            // Pass a file path so osx-sign does not write a temp plist per
            // signed file.
            optionsForFile: (filePath) =>
              /\((Plugin|GPU|Renderer)\)\.app/.test(filePath)
                ? {}
                : { entitlements: MAC_ENTITLEMENTS },
          },
        }
      : {}),
    ...(shouldNotarizeMac
      ? {
          osxNotarize: osxNotarizeConfig,
        }
      : {}),
  },
  // node-pty ships Node-API prebuilds that work in Electron without rebuilding.
  rebuildConfig: { ignoreModules: ["node-pty"] },
  hooks: {
    prePackage: async (_config, platform, arch) => {
      runScript("generate-third-party-licenses.mts");
      runScript("build-go.mts", "file-sync", "--arch", arch);
      runScript("build-go.mts", "nativefs", "--arch", arch);
      if (osPackage.cliLauncher) {
        runScript("build-go.mts", "cli-launcher", "--arch", arch);
      }
      runScript("build-cli.mts", "--arch", arch);
      runScript(
        "fetch-cloudflared.mts",
        "--platform",
        platform,
        "--arch",
        arch,
      );
    },
    // Fail the build early if a node-pty update changes its prebuild layout.
    packageAfterCopy: async (_config, buildPath, _electron, platform, arch) => {
      const prebuild = path.join(buildPath, nodePtyPrebuildDir(platform, arch));
      for (const file of osPackage.ptyFiles) {
        const full = path.join(prebuild, file);
        const mode =
          file === NODE_PTY_SPAWN_HELPER ? fsConstants.X_OK : fsConstants.R_OK;
        try {
          accessSync(full, mode);
        } catch {
          throw new Error(`node-pty is not packaged correctly: ${full}`);
        }
      }
    },
    // osx-sign only warns on signing failure, which can silently leave an
    // ad-hoc bundle.
    postPackage: async (_config, { platform, outputPaths }) => {
      if (!shouldSignMac || platform !== "darwin") return;
      for (const out of outputPaths) {
        const app = path.join(out, `${names.appName}.app`);
        const shown = spawnSync("codesign", ["-dvv", app], {
          encoding: "utf8",
        });
        if (!/^Authority=/m.test(shown.stderr)) {
          throw new Error(
            `${app} isn't signed by APPLE_SIGNING_IDENTITY ("${signingIdentity}"): ` +
              "the signing identity's keychain may be locked, or no keychain " +
              "on the search list holds it (security find-identity -v -p codesigning). " +
              "For a locked keychain, DEBUG=electron-osx-sign prints codesign's own error.",
          );
        }
      }
    },
  },
  // ZIP is required alongside DMG for the in-app updater feed.
  makers: [
    new MakerDMG(
      {
        title: dmgVolumeName,
        // appdmg accepts ULMO (lzma), but electron-installer-dmg's type stops
        // at ULFO.
        format: "ULMO" as "ULFO",
        icon: "assets/icon.icns",
        background: dmgBackgroundFor(version),
        iconSize: DMG_ICON_SIZE,
        additionalDMGOptions: { window: { size: { ...DMG_WINDOW } } },
        contents: (opts) => [
          { ...DMG_APP_ICON, type: "file", path: opts.appPath },
          { ...DMG_APPS_ICON, type: "link", path: "/Applications" },
        ],
      },
      ["darwin"],
    ),
    new MakerZIP({}, ["darwin"]),
  ],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: "main/index.ts",
          config: "vite.node.config.ts",
          target: "main",
        },
        {
          entry: "main/preload.ts",
          config: "vite.node.config.ts",
          target: "preload",
        },
        {
          entry: "host/process/host.ts",
          config: "vite.node.config.ts",
          target: "main",
        },
      ],
      renderer: [
        {
          name: "main_window",
          config: "vite.renderer.config.ts",
        },
      ],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      // Off to avoid macOS keychain login prompts on ad-hoc bundles.
      [FuseV1Options.EnableCookieEncryption]: false,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      // Off so the packaged app can be modded by editing app.asar.
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: false,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
