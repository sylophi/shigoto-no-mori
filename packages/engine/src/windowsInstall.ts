import { dirname, join } from "node:path";
import { type Flavor, flavorNames } from "./flavor.ts";

export const windowsInstallRoot = (resourcesPath: string) =>
  dirname(dirname(resourcesPath));

export const windowsCliBinDir = (resourcesPath: string) =>
  join(windowsInstallRoot(resourcesPath), "bin");

export const windowsUpdateExe = (resourcesPath: string) =>
  join(windowsInstallRoot(resourcesPath), "Update.exe");

// Without a hyphen, as the Squirrel.Windows installs Velopack took over
// named theirs.
export const windowsPackageId = (flavor: Flavor) =>
  flavorNames(flavor).configDir.replaceAll("-", "_");
