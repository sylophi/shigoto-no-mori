import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter } from "node:path";
import { dirname, join, realpath } from "@shigomori/engine/canonicalPath";
import type { HandlerContext } from "../../shared/ipc/transport.ts";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as TestClock from "effect/testing/TestClock";
import {
  GIT_IDENTITY,
  isolatedGitEnv,
  isolateGit,
} from "../../../test/gitIsolation.ts";
import { own, SYNC_SPAWN } from "../../../test/testProcesses.mts";
import { writeStub } from "../../../packages/engine/test/lib/stubs.ts";

const appRoot = join(import.meta.dirname, "..", "..");

export const repoRoot = dirname(appRoot);

type Teardown = () => unknown;

export type Track = <T extends Teardown>(fn: T) => T;

export type Tracker = {
  track: Track;
  teardown(): Promise<void>;
};

// Runs teardowns in reverse and keeps going past a failing one, so a failure
// mid-scenario still releases every listener and socket.
export function makeTracker(): Tracker {
  const teardowns: Teardown[] = [];
  return {
    track: (fn) => {
      teardowns.push(fn);
      return fn;
    },
    async teardown() {
      for (const fn of teardowns.toReversed()) {
        try {
          await fn();
        } catch {
          // One failing teardown must not strand the rest.
        }
      }
    },
  };
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Loads vitest only once called, which keeps this module free of it for the
// scripts.
export async function waitFor(
  predicate: () => unknown,
  what: string,
  timeoutMs = 5_000,
): Promise<void> {
  const { vi } = await import("vitest");
  let threw = false;
  try {
    await vi.waitUntil(
      async () => {
        try {
          return await predicate();
        } catch (error) {
          threw = true;
          throw error;
        }
      },
      { timeout: timeoutMs, interval: 25 },
    );
  } catch (error) {
    if (threw) throw error;
    throw new Error(`timed out waiting for ${what}`, { cause: error });
  }
}

export function scrubbedGitEnv(): NodeJS.ProcessEnv {
  return { ...isolatedGitEnv(), LC_ALL: "C" };
}

// Applied to process.env itself, for code under test that runs git in THIS
// process. Unlike scrubbedGitEnv it leaves the locale alone.
export function scrubProcessGitEnv(extra: NodeJS.ProcessEnv = {}): void {
  isolateGit();
  Object.assign(process.env, extra);
}

export type SandboxGit = (cwd: string, ...args: string[]) => string;

export function sandboxGit(
  gitEnv: NodeJS.ProcessEnv = scrubbedGitEnv(),
): SandboxGit {
  const env = { ...GIT_IDENTITY, ...gitEnv };
  return (cwd, ...args) =>
    execFileSync("git", args, { ...SYNC_SPAWN, cwd, env, encoding: "utf8" });
}

export async function settleTurns(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

// `advance` runs whatever was due, then lets promise chains complete.
export function testClock() {
  const runtime = ManagedRuntime.make(TestClock.layer());
  return {
    context: runtime.runSync(Effect.context<never>()),
    advance: async (ms: number) => {
      await runtime.runPromise(TestClock.adjust(ms));
      await settleTurns();
    },
  };
}

export function handlerCtx(
  overrides: Partial<HandlerContext> = {},
): HandlerContext {
  return {
    connection: new AbortController().signal,
    notifier: () => () => {},
    ...overrides,
  };
}

export const scriptEnv = {
  projectBranch: "main",
  defaultBranch: "main",
  title: "",
  description: "",
};

// Resolved through realpath: macOS puts tmpdir behind a symlink, and git
// records the real path.
export function tempDir(prefix: string, track: Track): string {
  const dir = realpath(mkdtempSync(join(tmpdir(), prefix)));
  track(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function installFakeGh(
  root: string,
  script: string,
  track: Track,
  config = join(root, "gh-config"),
): void {
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeStub(bin, "gh", script);
  const path = process.env["PATH"];
  const ghConfig = process.env["GH_CONFIG_DIR"];
  process.env["PATH"] = `${bin}${delimiter}${path ?? ""}`;
  process.env["GH_CONFIG_DIR"] = config;
  track(() => {
    process.env["PATH"] = path;
    if (ghConfig === undefined) delete process.env["GH_CONFIG_DIR"];
    else process.env["GH_CONFIG_DIR"] = ghConfig;
  });
}

function readOrNull(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

export function fileEquals(path: string, want: string | null): boolean {
  return readOrNull(path) === want;
}

interface CliDoc {
  event?: string;
  [key: string]: unknown;
}

export interface CliResult {
  code: number;
  docs: CliDoc[];
  stderrTail: string;
}

function cliFailureMessage(result: CliResult, fallback: string): string {
  const error = result.docs.find(
    (doc) => doc.ok === false && typeof doc.error === "string",
  )?.error;
  return typeof error === "string"
    ? error
    : `${fallback} (CLI exit ${result.code})`;
}

type RunCli = (
  args: string[],
  onSpawn?: (pid: number) => void,
) => Promise<CliResult>;

export type CliRunner = {
  runCli: RunCli;
  sm(...args: string[]): Promise<CliResult>;
};

export function createCliRunner(
  binary: string,
  env: NodeJS.ProcessEnv,
): CliRunner {
  const runCli: RunCli = (args, onSpawn) =>
    new Promise((resolve, reject) => {
      const child = own(spawn(binary, ["--json", ...args], { env }));
      if (child.pid !== undefined) onSpawn?.(child.pid);
      let stdout = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      let stderrTail = "";
      child.stderr.on("data", (chunk) => {
        stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4000);
      });
      child.on("error", reject);
      child.on("close", (code) => {
        const docs: CliDoc[] = [];
        const lines = stdout.split("\n");
        lines.pop();
        for (const line of lines) {
          if (line.trim() === "") continue;
          try {
            docs.push(JSON.parse(line.trim()));
          } catch {
            // Non-JSON stdout line. The assertions read docs only.
          }
        }
        resolve({ code: code ?? -1, docs, stderrTail });
      });
    });
  async function sm(...args: string[]): Promise<CliResult> {
    const result = await runCli(args);
    if (result.code !== 0) {
      throw new Error(
        `sm ${args.join(" ")} failed: ${cliFailureMessage(result, "no error doc")}\n${result.stderrTail}`,
      );
    }
    return result;
  }
  return { runCli, sm };
}
