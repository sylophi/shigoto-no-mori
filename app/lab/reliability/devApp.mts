// A dev app on this machine as a device of its own (a dev profile,
// ../dev-app.md), driven over its windows' debugging port.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, type WriteStream } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { isAlive, signalIfAlive } from "../../../test/testProcesses.mts";
import { descendantsIn } from "@shigomori/engine/processTable/descendants";
import type { RendererApi } from "../../renderer/lib/runtime/pageApi.tsx";
import { devProfilePaths } from "../../scripts/lib/devProfile.mts";
import { pageApi, withPageApi } from "./pageApi.mts";
import { appDir, freePort, waitFor, type TraceLine } from "./util.mts";

export type DevAppOptions = {
  readonly profile: string;
  readonly repoName: string;
  readonly env: NodeJS.ProcessEnv;
  readonly needsTunnel: boolean;
  readonly signedOut?: true;
  readonly logs: WriteStream;
  readonly note?: (text: string) => void;
};

export class DevApp {
  readonly profile: string;
  readonly profileDir: string;
  readonly userDataDir: string;
  readonly logDir: string;
  readonly options: DevAppOptions;
  // A device revoked while the app was off, say, which a kept profile would
  // carry into every run after.
  stuckSignedOut = false;
  private debugPort = 0;
  private launched: ChildProcess | null = null;
  private browser: Browser | null = null;

  constructor(options: DevAppOptions) {
    this.options = options;
    this.profile = options.profile;
    const paths = devProfilePaths(this.profile);
    this.profileDir = paths.dir;
    this.userDataDir = paths.userData;
    this.logDir =
      process.platform === "darwin"
        ? join(
            homedir(),
            "Library",
            "Logs",
            `Shigoto no Mori (Dev) [${this.profile}]`,
          )
        : join(paths.userData, "logs");
  }

  // A clone of the host's seed, under the host profile's name, so two labs on
  // one account never show a project of the same name.
  get repo(): string {
    return join(this.profileDir, "repos", this.options.repoName);
  }

  get dataDir(): string {
    return join(this.profileDir, "data");
  }

  smdEnv(): NodeJS.ProcessEnv {
    return { ...process.env, SHIGOMORI_DATA_DIR: this.dataDir };
  }

  async launch(fresh: boolean): Promise<void> {
    this.debugPort = await freePort();
    const device = [
      "pnpm",
      "device",
      this.profile,
      ...(fresh ? ["--clone-login"] : []),
    ];
    const [command = "pnpm", ...args] =
      process.platform === "linux" && process.env["DISPLAY"] === undefined
        ? ["xvfb-run", "-a", ...device]
        : device;
    this.launched = spawn(command, args, {
      cwd: appDir,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        // main.log stamps local time with no zone, and the lab's Node and the
        // app's Electron may read it by different time zone data.
        TZ: "UTC",
        ...this.options.env,
        SHIGOMORI_DEBUG_PORT: String(this.debugPort),
      },
    });
    this.launched.stdout?.pipe(this.options.logs, { end: false });
    this.launched.stderr?.pipe(this.options.logs, { end: false });
    await this.attach(fresh);
  }

  async attach(fresh: boolean): Promise<void> {
    this.browser = await waitFor(
      `${this.profile}'s debugging port`,
      () => chromium.connectOverCDP(`http://127.0.0.1:${this.debugPort}`),
      240_000,
      1000,
    );
    const page = await waitFor(
      `${this.profile}'s window`,
      async () => this.windows()[0],
      60_000,
    );
    if (this.options.signedOut) return;
    await waitFor(
      `${this.profile} to be signed in and on the hub`,
      async () => {
        const read = await (
          await pageApi(page)
        ).evaluate(async (api) => {
          const [account, hub] = await Promise.all([
            api.run(api.account.status()),
            api.run(api.hub.status()),
          ]);
          return {
            signedIn: account.signedIn,
            connected: hub.socket.phase === "connected",
          };
        });
        this.stuckSignedOut = !read.signedIn;
        return read.signedIn && read.connected;
      },
      180_000,
      1000,
    );
    if (!this.options.needsTunnel) return;
    // The bound leaves room for the tunnel's own restarts.
    const started = Date.now();
    let told = started;
    await waitFor(
      `${this.profile}'s tunnel to be up`,
      async () => {
        const up = await (
          await pageApi(page)
        ).evaluate(
          async (api) => (await api.run(api.hub.status())).tunnel === "up",
        );
        if (!up && Date.now() - told >= 60_000) {
          told = Date.now();
          this.options.note?.(
            `${this.profile}'s tunnel is not up yet, ${Math.round((told - started) / 60_000)} min in`,
          );
        }
        return up;
      },
      180_000,
      1000,
    );
    this.options.note?.(
      `${this.profile}'s tunnel is up, ${Math.round((Date.now() - started) / 1000)} s after it signed in${fresh ? " (a new hostname)" : ""}`,
    );
  }

  windows(): Page[] {
    return (this.browser?.contexts() ?? [])
      .flatMap((context) => context.pages())
      .filter((page) => page.url().startsWith("shigomori-dev://"));
  }

  context() {
    const context = this.browser?.contexts()[0];
    if (context === undefined)
      throw new Error(`${this.profile} is not attached`);
    return context;
  }

  async eval<T>(fn: (api: RendererApi) => T | Promise<T>): Promise<T> {
    const page = this.windows()[0];
    if (page === undefined) throw new Error(`no ${this.profile} window`);
    return await withPageApi(page, fn);
  }

  hostPid(): number | null {
    const line = psTable("pid=,command=").find(
      (row) =>
        row.includes("node.mojom.NodeService") &&
        row.includes(`/profiles/${this.profile}`),
    );
    return line === undefined ? null : Number(line.trim().split(/\s+/)[0]);
  }

  listenerPort(): number | null {
    const pid = this.hostPid();
    if (pid === null) return null;
    let out = "";
    try {
      out = execFileSync(
        "lsof",
        ["-nPw", "-a", "-p", String(pid), "-iTCP", "-sTCP:LISTEN"],
        { encoding: "utf8" },
      );
    } catch {
      return null;
    }
    const match = /\s\*:(\d+) \(LISTEN\)/.exec(out);
    return match === null ? null : Number(match[1]);
  }

  // Not the launcher, whose renderer server other apps of the worktree load
  // from.
  appPids(): number[] {
    const rows = psTable("pid=,ppid=,command=").map((row) => {
      const [pid = "", ppid = "", ...command] = row.trim().split(/\s+/);
      return {
        pid: Number(pid),
        ppid: Number(ppid),
        command: command.join(" "),
      };
    });
    const ours = new Set(
      rows
        .filter(
          (row) =>
            row.command.includes(`/profiles/${this.profile}`) &&
            !row.command.includes("scripts/"),
        )
        .map((row) => row.pid),
    );
    const byPid = new Map(rows.map((row) => [row.pid, row]));
    const mains = rows
      .filter((row) => ours.has(row.pid))
      .map((row) => byPid.get(row.ppid))
      .filter((parent) => parent?.command.includes("/electron/dist/"));
    for (const main of mains) if (main !== undefined) ours.add(main.pid);
    for (let grew = true; grew;) {
      grew = false;
      for (const row of rows) {
        if (ours.has(row.ppid) && !ours.has(row.pid)) {
          ours.add(row.pid);
          grew = true;
        }
      }
    }
    return [...ours];
  }

  freeze(): number[] {
    const pids = this.appPids();
    for (const pid of pids) signalIfAlive(pid, "SIGSTOP");
    return pids;
  }

  thaw(pids: number[]): void {
    for (const pid of pids) signalIfAlive(pid, "SIGCONT");
  }

  async stop(): Promise<void> {
    await this.browser?.close().catch(() => {});
    this.browser = null;
    const launched = this.launched;
    this.launched = null;
    if (launched?.pid === undefined) return;
    // Electron leaves the launcher's process group, so the whole tree is
    // signalled.
    const tree = processTree(launched.pid);
    for (const pid of tree) signalIfAlive(pid, "SIGTERM");
    await waitFor(
      `${this.profile} to quit`,
      async () => tree.every((pid) => !isAlive(pid)),
      20_000,
    ).catch(() => {
      for (const pid of tree) signalIfAlive(pid, "SIGKILL");
    });
    await waitFor(
      `${this.profile} to exit`,
      async () => this.hostPid() === null,
      30_000,
    );
    this.reapOrphans();
  }

  kill(): void {
    const launched = this.launched;
    this.launched = null;
    if (launched?.pid === undefined) return;
    for (const pid of processTree(launched.pid)) signalIfAlive(pid, "SIGKILL");
  }

  private reapOrphans(): void {
    for (const row of psTable("pid=,ppid=,command=")) {
      const [pid = "", ppid = "", ...command] = row.trim().split(/\s+/);
      const line = command.join(" ");
      const ours =
        line.startsWith(join(appDir, "dist-cloudflared", "cloudflared")) ||
        (line.startsWith(join(appDir, "dist-file-sync", "file-sync")) &&
          line.includes(this.profileDir));
      if (ours && ppid === "1") signalIfAlive(Number(pid), "SIGTERM");
    }
  }

  // A cloned sign-in keeps the plain dev app's Clerk session, so this is the
  // account layer's.
  async revoke(): Promise<void> {
    if (this.windows().length === 0) return;
    await this.eval((api) => api.run(api.account.signOut())).catch(() => {});
  }

  removeProfile(): void {
    rmSync(this.profileDir, { recursive: true, force: true });
    rmSync(this.userDataDir, { recursive: true, force: true });
  }

  logSince(at: number, source: string): TraceLine[] {
    const lines: TraceLine[] = [];
    const main = join(this.logDir, "main.log");
    if (existsSync(main)) {
      for (const row of tailOf(main).split("\n")) {
        const match =
          /^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\] \[(\w+)\]\s+(.*)$/.exec(
            row,
          );
        if (match === null) continue;
        const lineAt = new Date(
          `${match[1]?.replace(" ", "T") ?? ""}Z`,
        ).getTime();
        if (lineAt < at) continue;
        lines.push({
          at: lineAt,
          source,
          level: match[2] ?? "info",
          text: match[3] ?? "",
        });
      }
    }
    for (const file of ["trace.log", "host-trace.log"]) {
      const path = join(this.logDir, file);
      if (!existsSync(path)) continue;
      for (const row of tailOf(path).split("\n")) {
        if (!row.includes('"outcome":"failed"')) continue;
        let span: {
          name?: string;
          start?: string;
          durationMs?: number;
          outcome?: string;
          attributes?: Record<string, unknown>;
          error?: unknown;
        };
        try {
          span = JSON.parse(row) as typeof span;
        } catch {
          continue;
        }
        const startAt = new Date(span.start ?? "").getTime();
        const endAt = startAt + (span.durationMs ?? 0);
        if (!(endAt >= at)) continue;
        lines.push({
          at: endAt,
          source,
          level: `span-${span.outcome ?? "?"}`,
          text: `${span.name ?? "?"} (${Math.round(span.durationMs ?? 0)} ms) ${JSON.stringify(span.error ?? span.attributes ?? {}).slice(0, 240)}`,
        });
      }
    }
    return lines;
  }
}

function tailOf(path: string): string {
  const text = readFileSync(path, "utf8");
  return text.length > 4_000_000 ? text.slice(-4_000_000) : text;
}

function psTable(format: string): string[] {
  return execFileSync("ps", ["-Ao", format], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).split("\n");
}

function processTree(root: number): number[] {
  return [root, ...descendantsIn(psTable("pid=,ppid=").join("\n"), root)];
}
