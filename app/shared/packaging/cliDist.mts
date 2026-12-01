// Node builtins and flavor.ts only so plain node scripts can import this
// without a bundler.
import { mkdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { type Flavor, flavorNames } from "@shigomori/engine/flavor";

export const CLI_DIST_DIR = "dist-cli";

export function cliBinaryName(flavor: Flavor): string {
  return flavorNames(flavor).binaryName;
}

export function cliAliasName(flavor: Flavor): string {
  return flavorNames(flavor).alias;
}

export function cliDataDirName(flavor: Flavor): string {
  return flavorNames(flavor).dataDir;
}

export function cliUserBinDir(): string {
  const xdg = process.env.XDG_BIN_HOME;
  if (xdg !== undefined && xdg !== "" && isAbsolute(xdg)) return xdg;
  return join(homedir(), ".local", "bin");
}

export function replaceWithSymlinkSync(target: string, link: string): void {
  const dir = dirname(link);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${basename(link)}.tmp-${process.pid}`);
  rmSync(tmp, { force: true });
  symlinkSync(target, tmp);
  renameSync(tmp, link);
}
