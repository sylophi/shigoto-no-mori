// A symlink, not a copy, so the command never drifts from the binary the app
// runs.
import { type Flavor, flavorNames } from "@shigomori/engine/flavor";
import { currentOf } from "@shigomori/engine/linuxInstall";
import { current } from "@shigomori/engine/platform";
import { lstat, readlink, rm } from "node:fs/promises";
import { delimiter, join } from "node:path";
import {
  replaceWithSymlinkSync,
  CLI_DIST_DIR,
  cliAliasName,
  cliBinaryName,
  cliUserBinDir,
} from "@shared/packaging/cliDist.mts";
import type { CliStatus } from "@shigomori/contracts/modules/cli";
import { cliBinaryOf } from "./binary";
import type { CliPlacement, Facts } from "./placement";
import { log } from "@shared/log";
import { envSetting } from "@shared/config";

function linkNames(flavor: Flavor): string[] {
  return [cliBinaryName(flavor), cliAliasName(flavor)];
}

function linkPath(flavor: Flavor): string {
  return join(cliUserBinDir(), cliBinaryName(flavor));
}

// A Linux install's is reached through current so the links move on with an
// update.
function linkTarget(facts: Facts): string | null {
  const binary = cliBinaryOf(facts);
  if (binary === null || !facts.packaged || current() === "darwin") {
    return binary;
  }
  return join(currentOf(facts.resourcesPath), cliBinaryName(facts.flavor));
}

const installedEnding = (flavor: Flavor) =>
  current() === "darwin"
    ? `/Contents/Resources/${cliBinaryName(flavor)}`
    : `/${flavorNames(flavor).configDir}/current/${cliBinaryName(flavor)}`;

// this-flavor: this flavor's binary at a location that has since moved. our-
// family: a shigomori-made link of the other kind, like the sm link to a
// checkout's dist-cli that the prod app leaves alone. foreign: anything else,
// never touched.
type LinkOwnership =
  | "missing"
  | "this-binary"
  | "this-flavor"
  | "our-family"
  | "foreign";

async function linkOwnership(
  facts: Facts,
  link: string,
): Promise<LinkOwnership> {
  const stat = await lstat(link).catch(() => null);
  if (stat === null) return "missing";
  if (!stat.isSymbolicLink()) return "foreign";
  const target = await readlink(link).catch(() => null);
  if (target === null) return "foreign";
  const binary = linkTarget(facts);
  if (binary !== null && target === binary) {
    return "this-binary";
  }
  const name = cliBinaryName(facts.flavor);
  const bundleTarget = target.endsWith(installedEnding(facts.flavor));
  const distTarget = target.endsWith(`/${CLI_DIST_DIR}/${name}`);
  if (facts.packaged ? bundleTarget : distTarget) return "this-flavor";
  if (bundleTarget || distTarget) return "our-family";
  return "foreign";
}

function isOnPath(dir: string): boolean {
  return (envSetting("PATH") ?? "")
    .split(delimiter)
    .some((entry) => entry === dir);
}

// Gatekeeper translocation mounts the bundle at a random read-only path that
// dies with the process, so a link to it would dangle.
function isTranslocated({ packaged, resourcesPath }: Facts): boolean {
  return packaged && resourcesPath.includes("/AppTranslocation/");
}

async function linkStatus(facts: Facts): Promise<CliStatus> {
  const binDir = cliUserBinDir();
  const base = {
    name: cliBinaryName(facts.flavor),
    aliasName: cliAliasName(facts.flavor),
    binDir,
    commandPath: linkPath(facts.flavor),
    placement: "link" as const,
    foreignPaths: [] as string[],
    onPath: isOnPath(binDir),
  };
  // Reports the worst link, with commandPath at the offending one.
  const severity = { installed: 0, missing: 1, stale: 2, foreign: 3 } as const;
  const links = await Promise.all(
    linkNames(facts.flavor).map(async (name) => {
      const link = join(binDir, name);
      return {
        link,
        state: stateOfOwnership(await linkOwnership(facts, link)),
      };
    }),
  );
  let state: keyof typeof severity = "installed";
  let worstLink = base.commandPath;
  for (const entry of links) {
    if (severity[entry.state] > severity[state]) {
      state = entry.state;
      worstLink = entry.link;
    }
  }
  const foreignPaths = links
    .filter((entry) => entry.state === "foreign")
    .map((entry) => entry.link);
  return { ...base, commandPath: worstLink, foreignPaths, state };
}

function stateOfOwnership(
  ownership: LinkOwnership,
): "installed" | "missing" | "stale" | "foreign" {
  switch (ownership) {
    case "missing":
      return "missing";
    case "this-binary":
      return "installed";
    case "this-flavor":
      return "stale";
    default:
      // The prod app reports, and refuses to manage, a checkout link.
      return "foreign";
  }
}

// Without force, a foreign occupant stays untouched.
async function pointLinksAt(
  facts: Facts,
  binary: string,
  force: boolean,
): Promise<void> {
  await Promise.all(
    linkNames(facts.flavor).map(async (name) => {
      const link = join(cliUserBinDir(), name);
      if (!force && (await linkOwnership(facts, link)) === "foreign") return;
      replaceWithSymlinkSync(binary, link);
    }),
  );
}

// force is the Settings Replace and install consent, so a foreign command can
// be fixed without a trip to the shell.
async function installLinks(facts: Facts, force: boolean): Promise<CliStatus> {
  const status = await linkStatus(facts);
  if (status.state === "foreign" && !force) {
    throw new Error(
      `${status.commandPath} already exists and wasn't created by ` +
        "Shigoto no Mori. Remove it first if you want the app to " +
        "manage the link.",
    );
  }
  if (isTranslocated(facts)) {
    throw new Error(
      "macOS is running this app from a temporary location (App " +
        "Translocation). Move it to Applications and relaunch, then " +
        "install.",
    );
  }
  const binary = linkTarget(facts);
  if (binary === null) throw new Error("No CLI binary is available to link.");
  await pointLinksAt(facts, binary, force);
  return linkStatus(facts);
}

// Accepts our-family on purpose: nuke also takes the checkout link the prod app
// otherwise refuses to manage.
async function uninstallCliLinks(facts: Facts): Promise<void> {
  await Promise.all(
    linkNames(facts.flavor).map(async (name) => {
      const link = join(cliUserBinDir(), name);
      const ownership = await linkOwnership(facts, link);
      if (ownership === "missing" || ownership === "foreign") return;
      await rm(link, { force: true }).catch(() => undefined);
    }),
  );
}

// Never an install: consent was given at install time, and failures only log.
async function repairCliLinks(facts: Facts): Promise<void> {
  if (isTranslocated(facts)) return;
  const status = await linkStatus(facts);
  if (status.state !== "stale") return;
  const binary = linkTarget(facts);
  if (binary === null) return;
  try {
    await pointLinksAt(facts, binary, false);
  } catch (err) {
    log.warn("[cli] link repair failed", err);
  }
}

export const links: CliPlacement = {
  status: linkStatus,
  install: installLinks,
  remove: uninstallCliLinks,
  repair: repairCliLinks,
};
