import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { GIT_IDENTITY, isolatedGitEnv } from "../../../test/gitIsolation.ts";

export const appDir = resolve(import.meta.dirname, "../..");
export const repoDir = resolve(appDir, "..");

export const sleep = (ms: number) =>
  new Promise<void>((done) => setTimeout(done, ms));

export function freePort(): Promise<number> {
  return new Promise((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

// A page that stops answering must fail its check, not hang the run.
export function within<T>(
  ms: number,
  what: string,
  promise: Promise<T>,
): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_done, fail) =>
      setTimeout(
        () => fail(new Error(`${what} did not answer in ${ms} ms`)),
        ms,
      ),
    ),
  ]);
}

export async function waitFor<T>(
  what: string,
  check: () => Promise<T | null | undefined | false>,
  ms: number,
  every = 250,
): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    let value: T | null | undefined | false = null;
    try {
      value = await check();
    } catch {
      // Not yet.
    }
    if (value) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(every);
  }
}

export type TraceLine = {
  readonly at: number;
  readonly source: string;
  readonly level: string;
  readonly text: string;
};

export function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, {
    cwd,
    env: { ...isolatedGitEnv(), ...GIT_IDENTITY },
    stdio: "ignore",
  });
}

export async function answers(url: string): Promise<boolean> {
  try {
    await fetch(url);
    return true;
  } catch {
    return false;
  }
}

export function envFile(
  name: ".env.ports" | ".env.local",
): NodeJS.Dict<string> {
  if (name === ".env.ports") {
    spawnSync(process.execPath, [join(appDir, "scripts", "ensure-ports.mts")], {
      cwd: appDir,
      stdio: "ignore",
    });
  }
  return parseEnv(readFileSync(join(appDir, name), "utf8"));
}
