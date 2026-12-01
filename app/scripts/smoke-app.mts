#!/usr/bin/env node
// Smoke-tests a packaged app: the store opens on a fresh and on an empty
// data folder, and, with APPLE_SIGNING_IDENTITY set, it updates itself.
// It uses the build's own userData and logs folder, so run it where that
// build is not installed, and nuke a test flavor's after.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isolateGit } from "../../test/gitIsolation.ts";
import {
  endAll,
  isAlive,
  onRunEnd,
  own,
  signalIfAlive,
} from "../../test/testProcesses.mts";
import { leaveTestTemp, ownTestTemp } from "../../test/testTemp.mts";

const OPEN_WITHIN_MS = 60_000;
const QUIT_WITHIN_MS = 20_000;
// The app's first check waits a minute out, then downloads and verifies.
const STAGE_WITHIN_MS = 4 * 60_000;
const RESTART_WITHIN_MS = 2 * 60_000;
let serving: number | undefined;

const argument = process.argv[2];
const mode = process.argv[3];
const serveAt = mode === "--serve" ? process.argv[4] : undefined;
const installedAt =
  mode === "--update-installed"
    ? { app: process.argv[4] ?? "", dataDir: process.argv[5] ?? "" }
    : undefined;
if (
  argument === undefined ||
  !argument.endsWith(".app") ||
  (mode === "--serve" && !/^\d+$/.test(serveAt ?? "")) ||
  (mode === "--update-installed" &&
    (!installedAt?.app.endsWith(".app") || installedAt.dataDir === "")) ||
  (mode !== undefined && mode !== "--serve" && mode !== "--update-installed")
) {
  console.error(
    "usage: smoke-app.mts <path to the .app> [--serve <port> | --update-installed <installed .app> <its data dir>]",
  );
  process.exit(2);
}
const bundle: string = argument;
ownTestTemp("smoke");
isolateGit();
// A signal ends the smoke with no exit handlers, ownTestTemp's among them.
onRunEnd(() => {
  if (serving !== undefined) quitServed(serving);
  endAll();
  leaveTestTemp();
});
const appName = basename(bundle, ".app");
const executableIn = (app: string) => join(app, "Contents", "MacOS", appName);
const logs = join(homedir(), "Library", "Logs", appName);

const sizeOf = (path: string) => (existsSync(path) ? statSync(path).size : 0);
// A failure shows only what this run added to each log.
const logsAtStart = new Map(
  ["main.log", "host-trace.log"].map((file) => {
    const path = join(logs, file);
    return [path, sizeOf(path)];
  }),
);

async function until(done: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (done()) return true;
    // oxlint-disable-next-line no-await-in-loop -- polling the folder
    await sleep(250);
  }
  return done();
}

function printLogs(dataDir?: string): void {
  const files = [...logsAtStart.keys()];
  if (dataDir !== undefined) {
    files.push(join(dataDir, "updater.json"));
    files.push(join(dataDir, "updates", "install.log"));
  }
  for (const path of files) {
    if (!existsSync(path)) continue;
    const text = readFileSync(path);
    const from = logsAtStart.get(path) ?? 0;
    const added = text.subarray(from <= text.length ? from : 0).toString();
    console.log(`--- ${path}${logsAtStart.has(path) ? " (this run's)" : ""}`);
    console.log(added.split("\n").slice(-40).join("\n"));
  }
}

async function stop(pid: number, exited: () => boolean): Promise<void> {
  if (exited()) return;
  signalIfAlive(pid, "SIGTERM");
  if (!(await until(exited, QUIT_WITHIN_MS))) signalIfAlive(pid, "SIGKILL");
  await until(exited, QUIT_WITHIN_MS);
}

// Through its main process: ended with the rest of its tree, the host goes
// first and the app restarts it as a crash. Synchronous, as a run's end
// can't wait on the event loop to reap the child.
function quitServed(pid: number): void {
  signalIfAlive(pid, "SIGTERM");
  const deadline = Date.now() + QUIT_WITHIN_MS;
  while (Date.now() < deadline) {
    const stat = spawnSync("/bin/ps", ["-o", "stat=", "-p", String(pid)], {
      encoding: "utf8",
    }).stdout.trim();
    if (stat === "" || stat.startsWith("Z")) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
}

async function launch(label: string, prepare: (dataDir: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "sm-smoke-"));
  const dataDir = join(root, "data");
  prepare(dataDir);
  const started = Date.now();
  const child = spawn(executableIn(bundle), [], {
    env: { ...process.env, SHIGOMORI_DATA_DIR: dataDir },
    stdio: "inherit",
  });
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  try {
    const open = await until(
      () =>
        exited ||
        (existsSync(join(dataDir, "store.db-wal")) &&
          existsSync(join(dataDir, "loopback.json"))),
      OPEN_WITHIN_MS,
    );
    if (!open || exited) {
      printLogs();
      throw new Error(
        `${label}: the store did not open within ${OPEN_WITHIN_MS / 1000} s${exited ? " (the app exited)" : ""}`,
      );
    }
    console.log(`${label}: the store opened in ${Date.now() - started} ms`);
  } finally {
    if (child.pid !== undefined) await stop(child.pid, () => exited);
    rmSync(root, { recursive: true, force: true });
  }
}

const plist = (app: string) => join(app, "Contents", "Info.plist");
const bundleIdOf = (app: string) =>
  execFileSync(
    "plutil",
    ["-extract", "CFBundleIdentifier", "raw", "-o", "-", plist(app)],
    { encoding: "utf8" },
  ).trim();
const versionOf = (app: string) =>
  execFileSync(
    "plutil",
    ["-extract", "CFBundleShortVersionString", "raw", "-o", "-", plist(app)],
    { encoding: "utf8" },
  ).trim();

// A prerelease gains a field (3.1.0-beta.1 to 3.1.0-beta.1.1), a full
// release a patch.
function newerThan(version: string): string {
  if (version.includes("-")) return `${version}.1`;
  const [major, minor, patch] = version.split(".").map(Number);
  return `${major}.${minor}.${(patch ?? 0) + 1}`;
}

type AppStatus = {
  pid: number;
  appVersion: string;
  state: {
    kind: string;
    version?: string;
    message?: string;
    install?: boolean;
  };
};
const statusIn = (dataDir: string): AppStatus | null => {
  try {
    return JSON.parse(readFileSync(join(dataDir, "updater.json"), "utf8"));
  } catch {
    return null;
  }
};

async function serveRelease(
  build: string,
  version: string,
  identity: string,
  root: string,
) {
  const release = join(root, "release", `${appName}.app`);
  // Only the outer bundle is re-signed. Its nested code keeps the build's
  // signatures.
  execFileSync("ditto", [build, release]);
  execFileSync("plutil", [
    "-replace",
    "CFBundleShortVersionString",
    "-string",
    version,
    plist(release),
  ]);
  execFileSync("codesign", [
    "--force",
    "--sign",
    identity,
    "--timestamp=none",
    "--preserve-metadata=entitlements,requirements,flags,runtime",
    release,
  ]);
  const zipName = `${appName}-darwin-${process.arch}-${version}.zip`;
  const zip = join(root, zipName);
  execFileSync("ditto", ["-c", "-k", "--keepParent", release, zip]);
  rmSync(join(root, "release"), { recursive: true, force: true });

  const server = createServer((request, response) => {
    if (request.url === "/zip") {
      response.writeHead(200, { "Content-Length": statSync(zip).size });
      createReadStream(zip).pipe(response);
      return;
    }
    const { port } = server.address() as AddressInfo;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify([
        {
          tag_name: `v${version}`,
          prerelease: version.includes("-"),
          body: "",
          published_at: new Date().toISOString(),
          assets: [
            {
              name: zipName,
              browser_download_url: `http://127.0.0.1:${port}/zip`,
            },
          ],
        },
      ]),
    );
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/releases`, server };
}

// An earlier app can leave its own loopback.json behind.
function loopbackSince(dataDir: string, since: number): Promise<boolean> {
  const loopback = join(dataDir, "loopback.json");
  return until(
    () => (statSync(loopback, { throwIfNoEntry: false })?.mtimeMs ?? 0) > since,
    OPEN_WITHIN_MS,
  );
}

function pressRestartToUpdate(dataDir: string): string | null {
  const pressed = spawnSync(
    "bun",
    [join(import.meta.dirname, "press-restart-to-update.mts"), dataDir],
    { encoding: "utf8", timeout: RESTART_WITHIN_MS },
  );
  if (pressed.error !== undefined) {
    return `the press didn't answer: ${pressed.error.message}`;
  }
  const said = pressed.stdout.trim();
  try {
    const outcome = JSON.parse(said) as { answer?: unknown; failed?: string };
    return "failed" in outcome
      ? (outcome.failed ?? "")
      : outcome.answer === null
        ? null
        : `it answered ${JSON.stringify(outcome.answer)}`;
  } catch {
    return `the press printed ${JSON.stringify(said)} (${pressed.stderr.trim()})`;
  }
}

async function update(identity: string) {
  // Real, as the installer resolves the app's path before it opens it.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "sm-smoke-update-")));
  const dataDir = join(root, "data");
  const installedDir = join(root, "installed");
  const installed = join(installedDir, `${appName}.app`);
  const version = versionOf(bundle);
  const next = newerThan(version);
  execFileSync("ditto", [bundle, installed]);
  const { url, server } = await serveRelease(bundle, next, identity, root);

  const child = spawn(executableIn(installed), [], {
    env: {
      ...process.env,
      SHIGOMORI_DATA_DIR: dataDir,
      SHIGOMORI_UPDATE_RELEASES_URL: url,
    },
    stdio: "inherit",
  });
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  // Opened by the installer through LaunchServices, so not our children.
  const opened = new Set<number>();
  const noteOpened = (pid: number) => opened.add(own(pid));
  const fail: (message: string) => never = (message) => {
    printLogs(dataDir);
    throw new Error(`the update: ${message}`);
  };
  const untilState = async (kind: string, gone: () => boolean) => {
    await until(() => {
      const state = statusIn(dataDir)?.state.kind;
      return gone() || state === kind || state === "error";
    }, STAGE_WITHIN_MS);
    return statusIn(dataDir);
  };
  try {
    const started = Date.now();
    const staged = await untilState("ready", () => exited);
    if (staged?.state.kind !== "ready") {
      fail(
        exited
          ? "the app exited before it staged the update"
          : staged?.state.kind === "error"
            ? `the app couldn't stage ${next}: ${staged.state.message}`
            : `the app didn't stage ${next} within ${STAGE_WITHIN_MS / 1000} s`,
      );
    }
    console.log(
      `the update: the app staged ${next} in ${Date.now() - started} ms`,
    );

    // Into a folder the swap can't write: the installer's reason must reach
    // the app it brings back.
    const request = join(dataDir, "updater-request.json");
    chmodSync(installedDir, 0o555);
    writeFileSync(
      `${request}.tmp`,
      JSON.stringify({
        action: "install",
        id: "smoke",
        appPid: staged.pid,
        requesterPid: process.pid,
      }),
    );
    renameSync(`${request}.tmp`, request);
    if (!(await until(() => exited, RESTART_WITHIN_MS))) {
      fail(
        existsSync(request)
          ? "the app never took the install request"
          : "the app took the install request and didn't quit",
      );
    }
    const back = await until(() => {
      const status = statusIn(dataDir);
      return status !== null && status.pid !== child.pid;
    }, RESTART_WITHIN_MS);
    const restored = statusIn(dataDir);
    if (restored !== null) noteOpened(restored.pid);
    chmodSync(installedDir, 0o755);
    if (!back)
      fail("the installer didn't bring the app back after its swap failed");
    const failed = await untilState("error", () => false);
    if (failed?.state.kind !== "error" || failed.state.install !== true) {
      fail(
        `the app came back without the installer's reason: ${JSON.stringify(failed?.state)}`,
      );
    }
    if (versionOf(installed) !== version) {
      fail(`a failed swap left ${versionOf(installed)} installed`);
    }
    console.log(
      `the update: a swap that couldn't write came back as ${version}, saying "${failed.state.message}"`,
    );

    // The installer opened it without the local release list, so its first
    // check would ask the real feed and drop the staged update.
    await stop(failed.pid, () => !isAlive(failed.pid));
    // Gone, so the end must not stop a pid another process may take.
    opened.delete(failed.pid);
    const startedAt = Date.now();
    const again = spawn(executableIn(installed), [], {
      env: {
        ...process.env,
        SHIGOMORI_DATA_DIR: dataDir,
        SHIGOMORI_UPDATE_RELEASES_URL: url,
      },
      stdio: "inherit",
    });
    // Stopping pid 0 would signal the smoke's own group.
    const { pid } = again;
    if (pid === undefined) fail("the app didn't start again");
    noteOpened(pid);
    await until(() => {
      const status = statusIn(dataDir);
      return (
        !isAlive(pid) || (status?.pid === pid && status.state.kind === "ready")
      );
    }, OPEN_WITHIN_MS);
    const ready = statusIn(dataDir);
    if (ready?.pid !== pid || ready.state.kind !== "ready") {
      fail(
        `the app started again didn't have ${next} ready: ${JSON.stringify(ready?.state)}`,
      );
    }
    // The updater's state and loopback.json are written by different
    // processes, so an app can read "ready" before it can be dialed.
    if (!(await loopbackSince(dataDir, startedAt))) {
      fail("the app started again didn't publish a fresh loopback");
    }
    const pressedAt = Date.now();
    const refused = pressRestartToUpdate(dataDir);
    if (refused !== null) fail(`Restart to update failed: ${refused}`);
    if (!(await until(() => !isAlive(pid), RESTART_WITHIN_MS))) {
      fail("the app answered Restart to update and didn't quit");
    }
    opened.delete(pid);
    console.log("the update: Restart to update answered, and the app quit");

    await until(
      () => runningFrom(executableIn(installed)) !== null,
      RESTART_WITHIN_MS,
    );
    const relaunched = runningFrom(executableIn(installed));
    if (relaunched === null) fail("the installer didn't open the app again");
    noteOpened(relaunched);
    if (versionOf(installed) !== next) {
      fail(`the app came back as ${versionOf(installed)}, not ${next}`);
    }
    if (!(await loopbackSince(dataDir, pressedAt))) {
      fail("the relaunched app didn't open its store on the same data folder");
    }
    const leftovers = readdirSync(installedDir).filter(
      (name) => name !== `${appName}.app`,
    );
    if (leftovers.length > 0) fail(`the swap left ${leftovers.join(", ")}`);
    const stagedDir = join(dataDir, "updates", "staged");
    if (existsSync(stagedDir) && readdirSync(stagedDir).length > 0) {
      fail("the swap left the update staged");
    }
    console.log(
      `the update: ${version} swapped for ${next} and opened again (pid ${relaunched})`,
    );
  } finally {
    chmodSync(installedDir, 0o755);
    if (!exited && child.pid !== undefined) await stop(child.pid, () => exited);
    await Promise.all([...opened].map((pid) => stop(pid, () => !isAlive(pid))));
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

function runningFrom(executable: string): number | null {
  const line = execFileSync("ps", ["-axo", "pid=,command="], {
    encoding: "utf8",
  })
    .split("\n")
    .map((row) => row.trim())
    .find((row) => row.replace(/^\d+\s+/, "").startsWith(executable));
  return line === undefined ? null : Number.parseInt(line, 10);
}

// The step before a cut (app/lab/release.md, gate 2). The installer reopens
// the app on the local release list too, so however the smoke ends, it
// reopens the app on the real feed.
async function updateInstalled(
  identity: string,
  installed: string,
  dataDir: string,
) {
  const version = versionOf(installed);
  const next = newerThan(version);
  // The app reads its version from the bundle's package.json, which a
  // signature can't change.
  if (versionOf(bundle) !== next) {
    throw new Error(
      `the build is ${versionOf(bundle)}: make it as ${next} (pnpm -C app pkg set version=${next} before packaging)`,
    );
  }
  const resources = join(installed, "Contents", "Resources");
  const binary = readdirSync(resources).find((name) => /^sm\w*$/.test(name));
  if (binary === undefined) throw new Error(`no sm binary in ${resources}`);
  const signedIn = () => {
    // The run's config folder holds no pointer to the app's data folder.
    const devices = spawnSync(join(resources, binary), ["--json", "devices"], {
      encoding: "utf8",
      env: { ...process.env, SHIGOMORI_DATA_DIR: dataDir },
    });
    return devices.status === 0 && devices.stdout.includes('"thisDevice"');
  };
  const fail: (message: string) => never = (message) => {
    printLogs(dataDir);
    throw new Error(`the installed app's update: ${message}`);
  };
  const before = statusIn(dataDir);
  if (before === null || !isAlive(before.pid)) {
    fail(`${installed} isn't running on ${dataDir}`);
  }
  if (!signedIn()) fail("the installed app isn't signed in");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "sm-candidate-")));
  const { url, server } = await serveRelease(bundle, next, identity, root);
  let owed = false;
  const forgetOwed = onRunEnd(() => {
    if (owed) {
      console.error(
        `the installed app may be on a stand-in release list that is gone: quit ${installed} and open it again`,
      );
    }
  });
  try {
    // A busy app asks first.
    execFileSync("osascript", [
      "-e",
      `tell application id "${bundleIdOf(installed)}" to quit`,
    ]);
    const quitting = before.pid;
    if (!(await until(() => !isAlive(quitting), STAGE_WITHIN_MS))) {
      fail("the installed app didn't quit");
    }
    owed = true;
    const startedAt = Date.now();
    openInstalled(installed, "--env", `SHIGOMORI_UPDATE_RELEASES_URL=${url}`);
    await until(() => {
      const status = statusIn(dataDir);
      return (
        status !== null &&
        status.pid !== quitting &&
        status.state.kind === "ready" &&
        status.state.version === next
      );
    }, STAGE_WITHIN_MS);
    const ready = statusIn(dataDir);
    if (ready?.state.kind !== "ready" || ready.state.version !== next) {
      fail(`the app didn't stage ${next}: ${JSON.stringify(ready?.state)}`);
    }
    console.log(
      `the installed app: ${next} staged, pressing Restart to update`,
    );
    if (!(await loopbackSince(dataDir, startedAt))) {
      fail("the reopened app didn't publish a fresh loopback");
    }
    const refused = pressRestartToUpdate(dataDir);
    if (refused !== null) fail(`Restart to update failed: ${refused}`);
    const back = await until(() => {
      const status = statusIn(dataDir);
      return (
        status !== null &&
        status.pid !== ready.pid &&
        isAlive(status.pid) &&
        status.appVersion === next &&
        versionOf(installed) === next
      );
    }, RESTART_WITHIN_MS);
    if (!back) {
      fail(
        `the app didn't come back as ${next} (it is ${versionOf(installed)})`,
      );
    }
    if (!(await until(signedIn, OPEN_WITHIN_MS))) {
      fail(`the app came back as ${next}, signed out`);
    }
    console.log(
      `the installed app: ${version} updated to ${next} through Restart to update, and back signed in`,
    );
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
    if (owed) await reopenOnRealFeed(installed, dataDir);
    forgetOwed();
  }
}

// `open` hands the app its caller's environment, and the app keeps
// launchd's variables of it, TMPDIR among them, through every relaunch.
// The smoke's TMPDIR would outlive the run there.
function openInstalled(installed: string, ...args: string[]): void {
  execFileSync("/usr/bin/open", ["-a", installed, ...args], { env: {} });
}

async function reopenOnRealFeed(installed: string, dataDir: string) {
  const byHand = `quit ${installed} and open it again, so it checks the real feed`;
  try {
    // The status can still name the app before.
    const running =
      runningFrom(executableIn(installed)) ?? statusIn(dataDir)?.pid;
    if (running !== undefined && isAlive(running)) {
      execFileSync("osascript", [
        "-e",
        `tell application id "${bundleIdOf(installed)}" to quit`,
      ]);
      if (!(await until(() => !isAlive(running), STAGE_WITHIN_MS))) {
        console.error(`the installed app didn't quit: ${byHand}`);
        return;
      }
    }
    openInstalled(installed);
    console.log("the installed app: opened again on the real feed");
  } catch (error) {
    console.error(`${String(error)}: ${byHand}`);
  }
}

const identity = process.env.APPLE_SIGNING_IDENTITY;
if (installedAt !== undefined) {
  if (identity === undefined || identity === "") {
    console.error(
      "--update-installed signs the candidate: set APPLE_SIGNING_IDENTITY",
    );
    process.exit(2);
  }
  await updateInstalled(identity, installedAt.app, installedAt.dataDir);
  process.exit(0);
}

await launch("a data folder that does not exist", () => {});
await launch("a data folder holding an empty store.db", (dataDir) => {
  mkdirSync(dataDir);
  writeFileSync(join(dataDir, "store.db"), "");
});
async function serve(port: string) {
  const root = mkdtempSync(join(tmpdir(), "sm-serve-"));
  const dataDir = join(root, "data");
  const child = spawn(executableIn(bundle), [], {
    env: {
      ...process.env,
      SHIGOMORI_DATA_DIR: dataDir,
      SHIGOMORI_DEBUG_PORT: port,
    },
    stdio: "inherit",
    // A group of its own: a terminal's Ctrl-C reaches the smoke alone,
    // whose run end quits the app.
    detached: true,
  });
  serving = child.pid;
  const stopped = new Promise<void>((resolve) =>
    child.once("exit", () => resolve()),
  );
  console.log(`serving on 127.0.0.1:${port}, the data folder ${dataDir}`);
  await stopped;
  serving = undefined;
  rmSync(root, { recursive: true, force: true });
}

if (identity === undefined || identity === "") {
  console.log(
    "the update: skipped, with no APPLE_SIGNING_IDENTITY to sign a newer copy",
  );
} else {
  await update(identity);
}
if (serveAt !== undefined) await serve(serveAt);
