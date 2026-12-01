// A process runs from its version's folder to its end, so `current` moving
// on changes nothing that runs.
import { basename, dirname, join } from "node:path";
import { realpath } from "./canonicalPath.ts";
import { type Flavor, flavorNames } from "./flavor.ts";
import type { FootprintPlace } from "./footprint.ts";

export type LinuxInstall = {
  readonly versions: string;
  readonly current: string;
  readonly unitName: string;
  readonly unit: string;
};

export const linuxInstall = (
  flavor: Flavor,
  place: Pick<FootprintPlace, "dataHome" | "configHome">,
): LinuxInstall => {
  const root = join(place.dataHome, flavorNames(flavor).configDir);
  const unitName = `${flavorNames(flavor).configDir}.service`;
  return {
    versions: join(root, "versions"),
    current: join(root, "current"),
    unitName,
    unit: join(place.configHome, "systemd", "user", unitName),
  };
};

// versions/ by its real path too, for a home reached through a link.
export const installedVersionOf = (
  install: LinuxInstall,
  realPath: string,
): string | undefined => {
  const folder = dirname(realPath);
  try {
    return dirname(folder) === realpath(install.versions)
      ? basename(folder)
      : undefined;
  } catch {
    return undefined;
  }
};

export const currentOf = (versionFolder: string) =>
  join(dirname(dirname(versionFolder)), "current");

export const HOST_RUNTIME = "node";
export const HOST_BUNDLE = "host.cjs";

export const linuxPackageName = (flavor: Flavor, version: string) =>
  `${flavorNames(flavor).configDir}-linux-x64-${version}`;

// A start failure (a store it can't open) that restarting won't fix.
export const CANT_START_EXIT = 3;

// A stop signals the host alone: its quit stops what it started. The stop
// waits as long as the app's quit does (main/hostProcess.ts).
export const unitText = (flavor: Flavor, install: LinuxInstall) => `[Unit]
Description=${flavorNames(flavor).appName}

[Service]
ExecStart="${join(install.current, HOST_RUNTIME)}" "${join(install.current, HOST_BUNDLE)}"
Restart=always
RestartSec=2
RestartPreventExitStatus=${CANT_START_EXIT}
KillMode=mixed
TimeoutStopSec=20

[Install]
WantedBy=default.target
`;
