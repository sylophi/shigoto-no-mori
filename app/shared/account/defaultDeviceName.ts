import { hostname } from "node:os";
import { current as currentPlatform } from "@shigomori/engine/platform";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

function shortHostname(host: string): string {
  const short = host.split(".")[0] ?? "";
  return short === "" ? host : short;
}

export type DefaultDeviceName = {
  name: string;
  // True when macOS scutil failed and hostname is standing in, so callers retry
  // before persisting.
  provisional: boolean;
};

// macOS keeps the friendly ComputerName separate from hostname. Only scutil
// reads it.
async function macComputerName(): Promise<string | null> {
  try {
    const { stdout } = await execFileP(
      "/usr/sbin/scutil",
      ["--get", "ComputerName"],
      { timeout: 2000 },
    );
    const name = stdout.trim();
    return name === "" ? null : name;
  } catch {
    return null;
  }
}

export async function defaultDesktopDeviceName(): Promise<DefaultDeviceName> {
  const fallback = { name: shortHostname(hostname()), provisional: false };
  if (currentPlatform() !== "darwin") return fallback;
  const computerName = await macComputerName();
  return computerName === null
    ? { ...fallback, provisional: true }
    : { name: computerName, provisional: false };
}

// Only a settled name is kept. A provisional one is probed again on the next
// ask.
export function settledDeviceName(
  suffix: () => string,
): () => Promise<DefaultDeviceName> {
  let settled: string | null = null;
  let inFlight: Promise<DefaultDeviceName> | null = null;
  return async () => {
    if (settled !== null) return { name: settled, provisional: false };
    inFlight ??= defaultDesktopDeviceName().finally(() => {
      inFlight = null;
    });
    const resolved = await inFlight;
    const name = `${resolved.name}${suffix()}`;
    if (!resolved.provisional) settled = name;
    return { name, provisional: resolved.provisional };
  };
}
