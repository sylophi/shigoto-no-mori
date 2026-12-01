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
