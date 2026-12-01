import type { OutdatedSide } from "@shigomori/contracts/errors";
import { listed } from "@shigomori/contracts/words";
import type { RemoteDeviceStatus } from "./deviceStatus.ts";

// Modules that read as one thing share a name.
const MODULE_NAMES: Record<string, string> = {
  updater: "updates",
  worktreeData: "worktrees",
  git: "Git status",
  githubCli: "pull requests",
  fs: "folder browsing",
  shigomori: "project settings",
  packageScripts: "package scripts",
  mirror: "mirrors",
  sync: "worktree moves",
  forward: "port forwarding",
  portPool: "port pool",
  globalConfig: "settings",
  sharedSettings: "shared settings",
  cli: "CLI install",
  agents: "agent hooks",
  runtime: "data folder",
  hygiene: "storage",
  terrier: "Terrier",
};

const NAMED = 4;

// "terminals, scripts and 3 more".
function modulesListed(modules: readonly string[]): string {
  const names = [
    ...new Set(modules.map((module) => MODULE_NAMES[module] ?? module)),
  ];
  return names.length <= NAMED
    ? listed(names)
    : listed([
        ...names.slice(0, NAMED - 1),
        `${names.length - NAMED + 1} more`,
      ]);
}

export function outdatedNote(
  label: string,
  status: Extract<RemoteDeviceStatus, { outdated: OutdatedSide }>,
): string {
  if (status.phase === "outdated") {
    return status.outdated === "peer"
      ? `${label} runs a version of Shigoto no Mori too old to connect to. Update it from ${label} itself.`
      : `This device runs a version of Shigoto no Mori too old to connect to ${label}. Update this device.`;
  }
  const what = modulesListed(status.modules);
  return status.outdated === "peer"
    ? `${label} runs an older version of Shigoto no Mori. Until it updates, its ${what} can't be used from here.`
    : `This device runs an older version of Shigoto no Mori than ${label}. Until it updates, it can't use ${label}'s ${what}.`;
}

// The refusal can be one a peer passed on about a third device, so both may
// have names.
export function outdatedCallNote(
  older: string | undefined,
  newer: string | undefined,
): string | undefined {
  if (older === undefined && newer === undefined) return undefined;
  return older === undefined
    ? `This device runs an older version of Shigoto no Mori than ${newer}. Update this device to do this.`
    : `${older} runs an older version of Shigoto no Mori${newer === undefined ? "" : ` than ${newer}`}. Update it to do this.`;
}
