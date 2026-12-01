// B is the host, a dev app on this machine. Clients reach it through switches
// (networkSwitch.mts): web (Chrome), A (desktop, LAN), C (tunnel only), and
// `smd` against A.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  type WriteStream,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import {
  chromium,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "playwright-core";
import { signalIfAlive } from "../../../test/testProcesses.mts";
import { devSignInToken } from "../devSignIn.mts";
import { DevApp } from "./devApp.mts";
import { withPageApi } from "./pageApi.mts";
import {
  Network,
  startHubFront,
  startListenerFront,
  startNetworkSwitch,
} from "./networkSwitch.mts";
import {
  answers,
  appDir,
  envFile,
  freePort,
  git,
  repoDir,
  waitFor,
  within,
  type TraceLine,
} from "./util.mts";

export const CLIENT_KINDS = ["web", "desktop", "tunnel", "terminal"] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

// Headless Chrome never hides a page, so the harness owns visibility.
const PAGE_HOOKS = `(() => {
  if (window.harnessSetHidden !== undefined) return;
  let hidden = false;
  Object.defineProperty(Document.prototype, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
  Object.defineProperty(Document.prototype, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  window.harnessSetHidden = (next) => {
    hidden = next;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const RealDate = Date;
  let offset = 0;
  class ShiftedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...args);
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  window.Date = ShiftedDate;
  window.harnessShiftClock = (ms) => {
    offset += ms;
  };
  const seen = new WeakSet();
  new MutationObserver(() => {
    for (const toast of document.querySelectorAll("[data-sonner-toast]")) {
      if (seen.has(toast)) continue;
      seen.add(toast);
      console.info("[toast] " + (toast.textContent ?? "").trim());
    }
  }).observe(document, { childList: true, subtree: true });
})();`;

declare global {
  interface Window {
    harnessSetHidden(hidden: boolean): void;
    harnessShiftClock(ms: number): void;
    Clerk?: {
      loaded?: boolean;
      session?: {
        getToken(options: { skipCache: boolean }): Promise<string | null>;
      } | null;
      client: {
        signIn: {
          create(options: object): Promise<{ createdSessionId: string | null }>;
        };
      };
      setActive(options: { session: string | null }): Promise<void>;
      signOut(): Promise<void>;
    };
  }
}

export class Tab {
  readonly name: string;
  readonly page: Page;
  readonly app: DevApp | null;
  cdp: CDPSession | null = null;

  constructor(name: string, page: Page, app: DevApp | null) {
    this.name = name;
    this.page = page;
    this.app = app;
  }

  async session(): Promise<CDPSession> {
    this.cdp ??= await this.page.context().newCDPSession(this.page);
    return this.cdp;
  }

  // A window hears only the event: Chromium's offline emulation also cuts
  // the window's loopback to its own host, which no real outage does.
  async setOffline(offline: boolean): Promise<void> {
    if (this.app !== null) {
      await this.page.evaluate((gone) => {
        window.dispatchEvent(new Event(gone ? "offline" : "online"));
      }, offline);
      return;
    }
    await (
      await this.session()
    ).send("Network.emulateNetworkConditions", {
      offline,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  }

  async setHidden(hidden: boolean): Promise<void> {
    await this.page.evaluate((next) => window.harnessSetHidden(next), hidden);
  }

  // Chrome's frozen lifecycle state does not hold for a shown page, and
  // headless shows every page, so it is paused in the debugger instead.
  async setFrozen(frozen: boolean): Promise<void> {
    const session = await this.session();
    if (frozen) {
      await session.send("Debugger.enable");
      await session.send("Debugger.pause");
    } else {
      await session.send("Debugger.resume").catch(() => {});
      await session.send("Debugger.disable").catch(() => {});
    }
  }
  // Only ahead: a real clock does not go back, and Effect's schedules read it.
  async advanceClock(ms: number): Promise<void> {
    await this.page.evaluate((offset) => window.harnessShiftClock(offset), ms);
  }
}

export type HostFacts = {
  readonly deviceId: string;
  readonly label: string;
  readonly projectId: string;
  readonly projectName: string;
};

export type LabOptions = {
  readonly headed: boolean;
  readonly out: string;
  // Keep the profiles and enrolled devices for the next run.
  readonly keep: boolean;
  readonly revokeHost: boolean;
  readonly clients: ReadonlySet<ClientKind>;
};

export type TerminalRun = {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly ms: number;
};

export class Lab {
  readonly trace: TraceLine[] = [];
  readonly tabs: Tab[] = [];
  readonly windows: Tab[] = [];
  readonly tag = basename(repoDir)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .slice(0, 24);
  readonly profile = `${this.tag}-host`;
  readonly browserDir = join(homedir(), ".smd-profiles", `${this.tag}-browser`);
  readonly webPort = Number(envFile(".env.ports").WEB_PORT);
  readonly origin = `http://localhost:${this.webPort}`;
  readonly smd = join(appDir, "dist-cli", "smd");
  readonly network = new Network();
  host!: HostFacts;
  readonly hostApp: DevApp;
  readonly desk: DevApp | null;
  readonly remote: DevApp | null;
  context!: BrowserContext;
  private webServer: ChildProcess | null = null;
  private readonly logs: WriteStream;
  private tabCount = 0;
  private windowCount = new Map<DevApp, number>();

  readonly options: LabOptions;

  constructor(options: LabOptions) {
    this.options = options;
    mkdirSync(options.out, { recursive: true });
    this.logs = createWriteStream(join(options.out, "processes.log"));
    const app = (profile: string, needsTunnel: boolean) =>
      new DevApp({
        profile,
        repoName: this.profile,
        env: {},
        needsTunnel,
        logs: this.logs,
        note: (text) => this.note(text),
      });
    this.hostApp = app(this.profile, true);
    this.desk =
      this.has("desktop") || this.has("terminal")
        ? app(`${this.tag}-desk`, false)
        : null;
    this.remote = this.has("tunnel") ? app(`${this.tag}-tunnel`, false) : null;
  }

  has(kind: ClientKind): boolean {
    return this.options.clients.has(kind);
  }

  // Every page a client shows.
  pages(): Tab[] {
    return [...this.tabs, ...this.windows];
  }

  note(text: string, level = "info"): void {
    this.trace.push({ at: Date.now(), source: "harness", level, text });
    console.log(`[reliability] ${text}`);
  }

  async startNetwork(): Promise<void> {
    const frontPort = await freePort();
    this.network.add(
      await startListenerFront(frontPort, async () =>
        this.hostApp.listenerPort(),
      ),
    );
    this.hostApp.options.env.SHIGOMORI_DIRECT_FRONT_PORT = String(frontPort);
    this.hostApp.options.env.SM_ACCOUNT_WEB_ORIGIN = this.origin;
    if (this.desk === null && this.remote === null) return;
    const hubUrl = envFile(".env.local").SM_DEVICE_HUB_URL;
    if (hubUrl === undefined)
      throw new Error("no SM_DEVICE_HUB_URL in .env.local");
    const hubFront = this.network.add(await startHubFront(hubUrl));
    for (const each of [this.desk, this.remote]) {
      if (each !== null) each.options.env.SM_DEVICE_HUB_URL = hubFront.url;
    }
    if (this.remote !== null) {
      this.remote.options.env.SHIGOMORI_DIAL_KINDS = "tunnel";
    }
    this.note(
      `B's listener front on ${frontPort}, the hub front on ${hubFront.port}`,
    );
  }

  async startWeb(): Promise<void> {
    if (await answers(this.origin)) return;
    this.note(`starting the web client on ${this.origin}`);
    this.webServer = spawn("pnpm", ["web:dev"], {
      cwd: appDir,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.webServer.stdout?.pipe(this.logs, { end: false });
    this.webServer.stderr?.pipe(this.logs, { end: false });
    await waitFor("the web client", () => answers(this.origin), 60_000);
  }

  smdJson<T>(args: string[], app: DevApp = this.hostApp): T {
    return JSON.parse(
      execFileSync(this.smd, ["--json", ...args], {
        env: app.smdEnv(),
        cwd: app.repo,
        encoding: "utf8",
      }),
    ) as T;
  }

  smdRun(args: string[], app: DevApp = this.hostApp): void {
    execFileSync(this.smd, args, {
      env: app.smdEnv(),
      cwd: app.repo,
      stdio: "ignore",
    });
  }

  terminal(args: string[], timeoutMs = 90_000): Promise<TerminalRun> {
    const app = this.desk;
    if (app === null) throw new Error("the terminal needs the desktop device");
    const started = Date.now();
    return new Promise((done) => {
      const child = spawn(this.smd, args, {
        env: app.smdEnv(),
        cwd: app.repo,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
      const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
      child.on("close", (code) => {
        clearTimeout(timer);
        const ms = Date.now() - started;
        const said = (stderr.trim() || stdout.trim()).split("\n")[0] ?? "";
        this.trace.push({
          at: Date.now(),
          source: "term",
          level: code === 0 ? "info" : `exit-${code ?? "killed"}`,
          text: `smd ${args.join(" ")} (${ms} ms): ${said.slice(0, 240)}`,
        });
        done({ code, stdout, stderr, ms });
      });
    });
  }

  // The devices match a repo by root commit: B's from a seed, A's a clone of
  // it.
  private seed(app: DevApp, origin: string | null): boolean {
    if (existsSync(app.dataDir)) return false;
    this.note(`seeding the profile ${app.profile}`);
    mkdirSync(join(app.profileDir, "repos"), { recursive: true });
    let from = origin;
    if (from === null) {
      from = join(app.profileDir, "seed");
      git(app.profileDir, "init", "-q", "-b", "main", from);
      git(from, "commit", "-q", "--allow-empty", "-m", "Initial");
    }
    git(app.profileDir, "clone", "-q", from, app.repo);
    execFileSync(
      this.smd,
      ["projects", "add", join(app.profileDir, "repos"), "--all", "--yes"],
      { env: app.smdEnv(), stdio: "ignore" },
    );
    return true;
  }

  // A goes first: a worktree's first window serves the renderer the others
  // load, and B must be free to quit and relaunch.
  async startDevices(): Promise<void> {
    if (!existsSync(this.smd)) {
      execFileSync(process.execPath, ["scripts/dev-cli.mts"], {
        cwd: appDir,
        stdio: "ignore",
      });
    }
    const hostFresh = this.seed(this.hostApp, null);
    const origin = join(this.hostApp.profileDir, "seed");
    const deskFresh = this.desk !== null && this.seed(this.desk, origin);
    const remoteFresh = this.remote !== null && this.seed(this.remote, origin);
    if (this.desk !== null) {
      this.note(`launching A, ${this.desk.profile}`);
      await this.desk.launch(deskFresh);
    }
    this.note(`launching B, ${this.hostApp.profile}`);
    await this.hostApp.launch(hostFresh);
    if (this.remote !== null) {
      this.note(`launching C, ${this.remote.profile}`);
      await this.remote.launch(remoteFresh);
    }
    const [status, projects] = await this.hostApp.eval((api) =>
      Promise.all([
        api.run(api.account.status()),
        api.run(api.projects.list()),
      ]),
    );
    const project = projects.find((p) => p.name === this.hostApp.profile);
    if (project === undefined) throw new Error("the host lists no project");
    this.host = {
      deviceId: await this.hostApp.eval((api) => api.deviceId),
      label: status.deviceName,
      projectId: project.id,
      projectName: project.name,
    };
    this.note(`host ${this.host.label} is ${this.host.deviceId}`);
    if (this.desk !== null) {
      // A's sends and brings are commands B runs.
      await this.hostApp.eval((api) =>
        api.run(api.account.setAcceptsCommands(true)),
      );
      await this.adoptWindows(this.desk, "desk", this.has("desktop") ? 2 : 0);
    }
    if (this.remote !== null) await this.adoptWindows(this.remote, "tun", 1);
  }

  // A relaunch restores the windows a quit left, so extras are closed.
  private async adoptWindows(
    app: DevApp,
    prefix: string,
    count: number,
  ): Promise<void> {
    const context = app.context();
    await context.addInitScript(PAGE_HOOKS);
    while (app.windows().length < Math.max(count, 1)) {
      const before = app.windows().length;
      await app.eval((api) => api.run(api.window.open({ route: "/" })));
      await waitFor(
        `${app.profile}'s new window`,
        async () => app.windows().length > before,
        30_000,
      );
    }
    for (const extra of app.windows().slice(Math.max(count, 1))) {
      await extra.close().catch(() => {});
    }
    if (count === 0) return;
    for (const page of app.windows().slice(0, count)) {
      await this.adoptWindow(app, prefix, page);
    }
  }

  async adoptWindow(app: DevApp, prefix: string, page: Page): Promise<Tab> {
    const number = (this.windowCount.get(app) ?? 0) + 1;
    this.windowCount.set(app, number);
    const tab = new Tab(`${prefix}${number}`, page, app);
    this.listen(tab);
    await page.waitForLoadState("domcontentloaded");
    await page.evaluate(PAGE_HOOKS);
    this.windows.push(tab);
    return tab;
  }

  async openWindow(app: DevApp, prefix: string): Promise<Tab> {
    const before = new Set(app.windows());
    await app.eval((api) => api.run(api.window.open({ route: "/" })));
    const page = await waitFor(
      `${app.profile}'s new window`,
      async () => app.windows().find((each) => !before.has(each)),
      30_000,
    );
    return await this.adoptWindow(app, prefix, page);
  }

  async closeWindow(tab: Tab): Promise<void> {
    await tab.page.close();
    this.windows.splice(this.windows.indexOf(tab), 1);
  }

  devicesLogSince(at: number): TraceLine[] {
    return [
      ...this.hostApp.logSince(at, "host"),
      ...(this.desk?.logSince(at, "A") ?? []),
      ...(this.remote?.logSince(at, "C") ?? []),
    ];
  }

  hostBranches(): string[] {
    const rows = this.smdJson<Array<{ branch: string | null }>>([
      "worktrees",
      "list",
      "--identities",
    ]);
    return rows.map((row) => row.branch ?? "").toSorted();
  }

  async startBrowser(): Promise<void> {
    const browserSwitch = this.network.add(await startNetworkSwitch());
    mkdirSync(this.browserDir, { recursive: true });
    this.context = await chromium.launchPersistentContext(this.browserDir, {
      channel: "chrome",
      headless: !this.options.headed,
      viewport: { width: 1440, height: 900 },
      // The harness cleans up on a signal itself. Playwright's handler
      // would close the browser and end the run before the apps stop.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      proxy: {
        server: `http://127.0.0.1:${browserSwitch.port}`,
        bypass: "localhost,127.0.0.1",
      },
    });
    await this.context.addInitScript(PAGE_HOOKS);
    for (const page of this.context.pages()) await page.close();
  }

  private listen(tab: Tab): void {
    const { page } = tab;
    page.on("console", (message) => {
      const text = message.text();
      if (/React DevTools|development keys|\[vite\]/.test(text)) return;
      this.trace.push({
        at: Date.now(),
        source: tab.name,
        level: message.type(),
        text,
      });
    });
    page.on("pageerror", (error) => {
      this.trace.push({
        at: Date.now(),
        source: tab.name,
        level: "pageerror",
        text: error.stack ?? error.message,
      });
    });
    page.on("requestfailed", (request) => {
      const url = request.url();
      if (url.includes("clerk-telemetry")) return;
      this.trace.push({
        at: Date.now(),
        source: tab.name,
        level: "requestfailed",
        text: `${request.method()} ${url.split("?")[0]} ${request.failure()?.errorText ?? ""}`,
      });
    });
  }

  async openTab(): Promise<Tab> {
    const page = await this.context.newPage();
    const tab = new Tab(`tab${++this.tabCount}`, page, null);
    this.listen(tab);
    await page.goto(this.origin);
    this.tabs.push(tab);
    return tab;
  }

  async closeTab(tab: Tab): Promise<void> {
    await tab.page.close();
    this.tabs.splice(this.tabs.indexOf(tab), 1);
  }

  async ensureSignedIn(tab: Tab): Promise<void> {
    const signedIn = () =>
      tab.page.evaluate(() => {
        const clerk = window.Clerk;
        return Boolean(clerk?.loaded && clerk.session);
      });
    await waitFor(
      "Clerk to load",
      () => tab.page.evaluate(() => Boolean(window.Clerk?.loaded)),
      120_000,
    );
    if (await signedIn()) return;
    this.note("signing the browser profile in to the dev account");
    const ticket = await devSignInToken();
    await tab.page.evaluate(async (redeem) => {
      const clerk = window.Clerk;
      if (clerk === undefined) throw new Error("no Clerk on the page");
      const attempt = await clerk.client.signIn.create({
        strategy: "ticket",
        ticket: redeem,
      });
      await clerk.setActive({ session: attempt.createdSessionId });
    }, ticket);
    await waitFor("the browser profile's sign-in", signedIn, 60_000, 1000);
  }

  async close(): Promise<void> {
    const apps = [this.remote, this.desk, this.hostApp].filter(
      (each): each is DevApp => each !== null,
    );
    // One failing or hanging step (signing out an app already signed out)
    // must not stop the rest.
    const step = async (what: string, run: () => unknown) => {
      try {
        await within(30_000, what, Promise.resolve().then(run));
      } catch (error) {
        this.note(`cleanup: ${what} failed: ${String(error)}`, "warning");
      }
    };
    // Nothing may stay frozen, or it could not be revoked or quit.
    for (const app of apps) {
      await step(`thawing ${app.profile}`, () => app.thaw(app.appPids()));
    }
    await step("the network", () => this.network.restore({ cut: true }));
    // B is kept unless asked or it read signed out. An app goes only once
    // it is up to sign out, or its device would stay enrolled with no profile.
    const going = (app: DevApp) =>
      !this.options.keep &&
      (app !== this.hostApp || this.options.revokeHost || app.stuckSignedOut);
    const dropped = apps.filter(
      (app) => going(app) && app.windows().length > 0,
    );
    for (const app of apps) {
      if (going(app) && !dropped.includes(app)) {
        this.note(
          `${app.profile} is kept: it is not up to sign itself out`,
          "warning",
        );
      }
    }
    if (!this.options.keep) {
      // The browser keeps its Clerk session, so the next run enrolls it again.
      const [tab] = this.tabs;
      if (tab !== undefined) {
        await step("signing the browser out", () =>
          withPageApi(tab.page, (api) => api.run(api.account.signOut())),
        );
      }
    }
    for (const app of dropped) {
      await step(`signing ${app.profile} out`, () => app.revoke());
    }
    // B and C before A, whose launcher serves their renderer, and every
    // app before the browser, the one a signal is most likely to cut.
    for (const app of apps) {
      await step(`stopping ${app.profile}`, () => app.stop());
    }
    await step("the browser", () => this.context?.close());
    await step("the switches", () => this.network.stop());
    if (this.webServer?.pid !== undefined) {
      signalIfAlive(-this.webServer.pid, "SIGTERM");
    }
    for (const app of dropped) app.removeProfile();
    this.logs.end();
  }
}
