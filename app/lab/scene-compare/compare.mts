// pnpm scenes:compare [--base <ref>] [--threshold <pixels>]: every scene and
// posed window drawn by the working tree and by a base ref, with the differing
// pairs written to a report.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isolateGit } from "../../../test/gitIsolation.ts";
import { ownTestTemp } from "../../../test/testTemp.mts";
import { onRunEnd, signalIfAlive } from "../../../test/testProcesses.mts";
import * as Predicate from "effect/Predicate";
import {
  chromium,
  type Browser,
  type Page,
  type Request,
} from "playwright-core";
import type { WindowStep } from "../fake-host/windows.ts";
import { freePort, repoDir, sleep } from "../reliability/util.mts";

const { values } = parseArgs({
  options: {
    base: { type: "string", default: "origin/main" },
    threshold: { type: "string", default: "20" },
  },
});
const base = values.base;
const threshold = Number(values.threshold);
const THEMES = ["light", "dark"] as const;
// Absorbs a gradient's rounding without hiding a colour change.
const CHANNEL_TOLERANCE = 16;

const out = join(import.meta.dirname, "report");
const started = Date.now();

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: repoDir, encoding: "utf8" }).trim();

// Git runs at the repository root, which the isolation still lets it find.
ownTestTemp("scenes");
isolateGit();

// realpath: macOS's temp dir is behind a symlink, which Vite resolves its
// way out of and then serves nothing from.
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "scenes-compare-")));
const baseCheckout = join(scratch, "base");
const servers: ChildProcess[] = [];
let browser: Browser | undefined;

// Each step tolerates the one before failing.
function cleanUp(): void {
  for (const server of servers) {
    if (server.pid) signalIfAlive(-server.pid, "SIGTERM");
  }
  try {
    git("worktree", "remove", "--force", baseCheckout);
  } catch {
    // Never added (the ref did not resolve), or its folder gone.
  }
  rmSync(scratch, { recursive: true, force: true });
  try {
    git("worktree", "prune");
  } catch {
    // Nothing to prune.
  }
}
const forget = onRunEnd(cleanUp);

async function serve(checkout: string): Promise<string> {
  const port = await freePort();
  servers.push(
    spawn(
      "node_modules/.bin/vite",
      ["--config", "lab/fake-host/vite.config.ts", "--port", String(port)],
      { cwd: join(checkout, "app"), detached: true, stdio: "ignore" },
    ),
  );
  const origin = `http://localhost:${port}`;
  for (let tries = 0; tries < 120; tries += 1) {
    const ready = await fetch(`${origin}/scenes.html`).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) return origin;
    await sleep(500);
  }
  throw new Error(`the fake host in ${checkout} did not start`);
}

type Shot =
  | { kind: "scene"; name: string }
  | {
      kind: "window";
      path: string;
      size: { width: number; height: number };
      steps: WindowStep[];
    };

const SCENE_VIEWPORT = { width: 1440, height: 1000 };
const WARM = { waitUntil: "networkidle", timeout: 300_000 } as const;

// Each page is loaded twice: on the first load Vite bundles the dependencies
// and reloads the page. On a cold CI runner that takes minutes.
// Keyed by kind and name: a scene and a window of one name are two shots, and
// neither is ever held against the other.
async function shotsOf(page: Page, origin: string): Promise<Map<string, Shot>> {
  await page.goto(`${origin}/scenes.html`, WARM);
  await page.goto(`${origin}/scenes.html`, WARM);
  const shots = new Map<string, Shot>();
  const scenes = await page
    .locator('a[href*="scene="]')
    .evaluateAll((links) =>
      links.map((link) =>
        new URL((link as HTMLAnchorElement).href).searchParams.get("scene"),
      ),
    );
  for (const name of scenes) {
    if (name !== null) shots.set(`scene-${name}`, { kind: "scene", name });
  }
  const windows = await page.locator("a[data-window]").evaluateAll((links) =>
    links.map((link) => {
      const { window, size, steps } = (link as HTMLElement).dataset;
      return { window, size, steps, path: link.getAttribute("href") ?? "/" };
    }),
  );
  for (const { window, path, size = "", steps = "[]" } of windows) {
    if (window === undefined) continue;
    const [width = 0, height = 0] = size.split("x").map(Number);
    shots.set(`window-${window}`, {
      kind: "window",
      path,
      size: { width, height },
      steps: JSON.parse(steps),
    });
  }
  if (windows.length > 0) {
    for (const shell of ["/", "/?shell=web"]) {
      await page.goto(`${origin}${shell}`, WARM);
      await page.goto(`${origin}${shell}`, WARM);
    }
  }
  return shots;
}

// The instant every page starts at. Its clock then moves only when a shot
// moves it, so what a page says about time (2m ago, a mirror between two of
// its cycles) is the same on both sides and from one run to the next.
const NOW = new Date("2026-06-01T12:00:00Z");
const TICK_MS = 100;
const SETTLE_MS = 1_000;

async function pass(page: Page, ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += TICK_MS) {
    await page.clock.fastForward(TICK_MS);
  }
}

// With two pages loading at once, the browser now and then cancels every
// module request of one of them, which leaves it blank, and the load after
// that can be cancelled too. Only that is loaded again, and each time is
// noted. A page blank for another reason is the app failing to start, and so
// is one that threw as it started, whatever was cancelled beside.
async function loadPage(
  page: Page,
  url: string,
  note: (retry: string) => void,
): Promise<void> {
  const cancelledBy = "net::ERR_ABORTED";
  for (let tries = 1; ; tries += 1) {
    let cancelled = 0;
    const count = (request: Request) => {
      if (
        request.resourceType() === "script" &&
        request.failure()?.errorText === cancelledBy
      ) {
        cancelled += 1;
      }
    };
    const thrown: string[] = [];
    const keep = (error: Error) => thrown.push(error.message);
    page.on("requestfailed", count);
    page.on("pageerror", keep);
    const failure = await page
      .goto(url)
      .then(() =>
        page
          .locator("#root > *")
          .first()
          .waitFor({ state: "attached", timeout: 5_000 }),
      )
      .then(
        () => undefined,
        (error: unknown) => String(error).split("\n")[0] ?? "",
      );
    page.off("requestfailed", count);
    page.off("pageerror", keep);
    if (failure === undefined) return;
    if (thrown[0] !== undefined) {
      throw new Error(`the page threw as it started (${thrown[0]})`);
    }
    const wasCancelled = cancelled > 0 || failure.includes(cancelledBy);
    if (!wasCancelled || tries === 3) {
      throw new Error(`the page did not come up (${failure})`);
    }
    note(`load ${tries} had ${cancelled} scripts cancelled (${failure})`);
  }
}

async function settled(page: Page): Promise<void> {
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
  await page.evaluate(() => document.fonts.ready);
}

// The page's clock is moved until the text shows, for at most half a minute
// of its time. Past that only real time passes, for a part still loading.
async function shown(page: Page, text: string): Promise<void> {
  const wanted = page.getByText(text).first();
  const deadline = performance.now() + 30_000;
  for (let ticks = 0; !(await wanted.isVisible()); ticks += 1) {
    if (performance.now() > deadline) throw new Error("it never showed");
    if (ticks < 300) await page.clock.fastForward(TICK_MS);
    await wanted.waitFor({ timeout: 50 }).catch(() => {});
  }
}

async function run(page: Page, step: WindowStep): Promise<void> {
  if ("expect" in step) return shown(page, step.expect);
  if ("click" in step) {
    const target =
      "role" in step.click
        ? page.getByRole(step.click.role as "button", { name: step.click.name })
        : page.getByText(step.click.text);
    await target.first().click();
  } else if ("press" in step) await page.keyboard.press(step.press);
  else if ("type" in step) await page.keyboard.type(step.type);
  else await page.evaluate(step.js);
  await pass(page, SETTLE_MS);
}

// Headless Chrome draws the terminal's WebGL blank, so its canvas is masked.
async function shoot(
  page: Page,
  origin: string,
  shot: Shot,
  theme: string,
  note: (retry: string) => void,
): Promise<Buffer> {
  const url =
    shot.kind === "window"
      ? new URL(shot.path, origin)
      : new URL(`/scenes.html?scene=${shot.name}`, origin);
  url.searchParams.set("theme", theme);
  await page.clock.setSystemTime(NOW);
  await page.setViewportSize(
    shot.kind === "window" ? shot.size : SCENE_VIEWPORT,
  );
  await loadPage(page, url.href, note);
  // Once for what the page starts by itself, once more for what that loaded.
  await pass(page, SETTLE_MS);
  await settled(page);
  await pass(page, SETTLE_MS);
  if (shot.kind === "window") {
    for (const step of shot.steps) {
      // Named, since Playwright's first line says only that it timed out.
      await run(page, step).catch((error: unknown) => {
        throw new Error(`the step ${JSON.stringify(step)} failed`, {
          cause: error,
        });
      });
    }
    // Off whatever the last click left it over, which would draw hovered.
    await page.mouse.move(0, 0);
    await pass(page, TICK_MS);
    await settled(page);
  }
  return page.locator("#root").screenshot({
    animations: "disabled",
    mask: [page.locator(".xterm canvas")],
  });
}

type Difference = { pixels: number; diff?: string };

// Compared on a canvas in a blank page, so no image library is needed.
// A change of size is all difference.
function compare(
  page: Page,
  baseShot: Buffer,
  headShot: Buffer,
): Promise<Difference> {
  return page.evaluate(
    async ([a, b, tolerance]) => {
      // oxlint-disable-next-line consistent-function-scoping -- this runs in the page, which sees nothing outside the function
      const load = async (png: string) =>
        createImageBitmap(
          await (await fetch(`data:image/png;base64,${png}`)).blob(),
        );
      const [before, after] = await Promise.all([load(a), load(b)]);
      if (before.width !== after.width || before.height !== after.height) {
        return { pixels: Math.max(before.width * before.height, 1) };
      }
      const { width, height } = before;
      const draw = (image?: ImageBitmap) => {
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("no 2d canvas");
        if (image) context.drawImage(image, 0, 0);
        return { canvas, context };
      };
      const x = draw(before).context.getImageData(0, 0, width, height).data;
      const y = draw(after).context.getImageData(0, 0, width, height).data;
      const { canvas, context } = draw();
      const marked = context.createImageData(width, height);
      let pixels = 0;
      for (let i = 0; i < x.length; i += 4) {
        let changed = false;
        for (let c = 0; c < 4; c += 1) {
          if (Math.abs((x[i + c] ?? 0) - (y[i + c] ?? 0)) > tolerance) {
            changed = true;
          }
        }
        if (changed) pixels += 1;
        const grey = ((x[i] ?? 0) + (x[i + 1] ?? 0) + (x[i + 2] ?? 0)) / 3;
        marked.data.set(changed ? [255, 0, 0, 255] : [grey, grey, grey, 64], i);
      }
      if (pixels === 0) return { pixels };
      context.putImageData(marked, 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return { pixels, diff: btoa(binary) };
    },
    [
      baseShot.toString("base64"),
      headShot.toString("base64"),
      CHANNEL_TOLERANCE,
    ] as const,
  );
}

const INSTALL_TIMEOUT_MS = 10 * 60_000;

// A base whose postinstall copies icons into public/ needs it run, since the
// install runs no scripts, or every comparison carries the icons.
const copyIconsInto = (checkout: string) => {
  const script = join(checkout, "app", "scripts", "copy-material-icons.mts");
  if (existsSync(script)) {
    execFileSync(process.execPath, [script], { stdio: "ignore" });
  }
};

try {
  const baseCommit = git("rev-parse", "--short", base);
  const headCommit = git("rev-parse", "--short", "HEAD");
  const dirty = git("status", "--porcelain") !== "";
  console.log(`base ${base} (${baseCommit}), installing…`);
  git("worktree", "add", "--detach", baseCheckout, base);
  // Bounded and with its output kept, or a stalled install reads as a hang.
  try {
    execFileSync(
      "pnpm",
      ["install", "--frozen-lockfile", "--ignore-scripts", "--prefer-offline"],
      {
        cwd: baseCheckout,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: INSTALL_TIMEOUT_MS,
        encoding: "utf8",
      },
    );
  } catch (error) {
    let which = "unknown";
    try {
      which = execFileSync("sh", ["-c", "command -v pnpm; pnpm --version"], {
        cwd: baseCheckout,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 10_000,
      })
        .trim()
        .replace("\n", ", ");
    } catch {
      which = "not found, or not answering";
    }
    const said = Predicate.hasProperty(error, "stderr")
      ? String(error.stderr)
      : "";
    throw new Error(
      `the base's install failed (pnpm: ${which}):\n${said || String(error)}`,
      { cause: error },
    );
  }
  copyIconsInto(baseCheckout);

  const [baseOrigin, headOrigin] = await Promise.all([
    serve(baseCheckout),
    serve(repoDir),
  ]);
  browser = await chromium.launch({ channel: "chrome" });
  // A context to a side, since a context's pages share one clock.
  const launched = browser;
  const sidePage = async (): Promise<Page> => {
    const context = await launched.newContext({
      viewport: SCENE_VIEWPORT,
      reducedMotion: "reduce",
    });
    // The dev server's reload socket, opened and left silent. With two pages
    // loading at once the browser can cancel one's requests, the socket's
    // among them, and Vite's client then reloads the page under the shot,
    // which leaves it loading for good.
    await context.routeWebSocket(/./, () => {});
    await context.clock.install({ time: NOW });
    await context.clock.pauseAt(NOW);
    const page = await context.newPage();
    // Every load starts from an empty profile: the app keeps its sidebar,
    // recents and drafts in the page's storage, where the shot before would
    // leave them.
    await page.addInitScript(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    return page;
  };
  const [basePage, headPage, diffPage] = await Promise.all([
    sidePage(),
    sidePage(),
    launched.newPage(),
  ]);
  const [baseShots, headShots] = await Promise.all([
    shotsOf(basePage, baseOrigin),
    shotsOf(headPage, headOrigin),
  ]);
  const both = [...headShots.keys()].filter((name) => baseShots.has(name));
  const added = [...headShots.keys()].filter((name) => !baseShots.has(name));
  const removed = [...baseShots.keys()].filter((name) => !headShots.has(name));

  rmSync(out, { recursive: true, force: true });
  for (const dir of ["base", "head", "diff"]) {
    mkdirSync(join(out, dir), { recursive: true });
  }
  const differing: { shot: string; pixels: number }[] = [];
  type Side = "base" | "head";
  const unshot: { shot: string; side: Side; reason: string }[] = [];
  const reloaded: { shot: string; side: Side; reason: string }[] = [];
  for (const name of both) {
    const [onBase, onHead] = [baseShots.get(name), headShots.get(name)];
    if (onBase === undefined || onHead === undefined) continue;
    for (const theme of THEMES) {
      const shot = `${theme}-${name}`;
      const noteFor = (side: Side) => (reason: string) => {
        reloaded.push({ shot, side, reason });
        console.log(`reloaded ${shot}  (${side}: ${reason})`);
      };
      const [baseShot, headShot] = await Promise.allSettled([
        shoot(basePage, baseOrigin, onBase, theme, noteFor("base")),
        shoot(headPage, headOrigin, onHead, theme, noteFor("head")),
      ]);
      // A scene that never settles is named in the report, not the end of the
      // run.
      if (baseShot.status === "rejected" || headShot.status === "rejected") {
        const why = [
          ["base", baseShot],
          ["head", headShot],
        ] as const;
        for (const [side, result] of why) {
          if (result.status !== "rejected") continue;
          const reason = String(result.reason).split("\n")[0] ?? "";
          unshot.push({ shot, side, reason });
          console.log(`unshot   ${shot}  (${side}: ${reason})`);
        }
        continue;
      }
      const before = baseShot.value;
      const after = headShot.value;
      const { pixels, diff } = await compare(diffPage, before, after);
      if (pixels <= threshold) continue;
      differing.push({ shot, pixels });
      writeFileSync(join(out, "base", `${shot}.png`), before);
      writeFileSync(join(out, "head", `${shot}.png`), after);
      if (diff) {
        writeFileSync(
          join(out, "diff", `${shot}.png`),
          Buffer.from(diff, "base64"),
        );
      }
      console.log(`differs  ${shot}  ${pixels} px`);
    }
  }

  const seconds = Math.round((Date.now() - started) / 1000);
  const total = both.length * THEMES.length;
  const lines = [
    "# Scene comparison",
    "",
    `Base \`${base}\` (${baseCommit}) against the working tree (${headCommit}${dirty ? ", with uncommitted changes" : ""}).`,
    `${differing.length} of ${total} shots differ by more than ${threshold} pixels. Took ${seconds} s.`,
    "",
  ];
  if (unshot.length > 0) {
    lines.push(
      "Couldn't shoot:",
      ...unshot.map(
        ({ shot, side, reason }) => `- ${shot} (${side}): ${reason}`,
      ),
      "",
    );
  }
  if (reloaded.length > 0) {
    lines.push(
      "Loaded again, after the browser cancelled a page's requests:",
      ...reloaded.map(
        ({ shot, side, reason }) => `- ${shot} (${side}): ${reason}`,
      ),
      "",
    );
  }
  if (differing.length > 0) {
    lines.push("| Shot | Pixels | Images |", "| --- | --- | --- |");
    for (const { shot, pixels } of differing) {
      lines.push(
        `| ${shot} | ${pixels} | [base](base/${shot}.png), [head](head/${shot}.png), [diff](diff/${shot}.png) |`,
      );
    }
    lines.push("");
  }
  if (added.length > 0) lines.push(`New: ${added.join(", ")}.`, "");
  if (removed.length > 0) lines.push(`Removed: ${removed.join(", ")}.`, "");
  writeFileSync(join(out, "report.md"), lines.join("\n"));
  console.log(
    `${differing.length} of ${total} shots differ (${seconds} s): ${join(out, "report.md")}`,
  );
  if (unshot.length > 0) {
    console.log(
      `${unshot.length} shots couldn't be taken (listed in the report)`,
    );
  }
  process.exitCode = differing.length > 0 || unshot.length > 0 ? 1 : 0;
} finally {
  await browser?.close().catch(() => {});
  cleanUp();
  forget();
}
