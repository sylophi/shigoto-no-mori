import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const RUN = "SM_TEST_RUN";
const ROOT = "SM_TEST_ROOT";
// Grace window for a newly created run folder before its pid file is written.
const UNCLAIMED_MS = 2 * 60 * 60_000;

let owned: { root: string; run: string } | undefined;

export function ownTestTemp(family: string): string {
  const inherited = process.env[RUN];
  if (inherited !== undefined && joinRun(inherited)) {
    process.env["XDG_CONFIG_HOME"] = join(inherited, "config");
    return inherited;
  }
  const root = process.env[ROOT] ?? join(tmpdir(), "sm-test");
  sweep(root);
  const run = claim(root, family);
  const userConfig = process.env["XDG_CONFIG_HOME"];
  process.env[ROOT] = root;
  process.env[RUN] = run;
  for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = run;
  // Isolate XDG_CONFIG_HOME so test runs do not contend on the machine's
  // data-dir lock.
  const config = join(run, "config");
  mkdirSync(config, { recursive: true });
  copyPackageManagers(config, userConfig);
  process.env["XDG_CONFIG_HOME"] = config;
  owned = { root, run };
  process.on("exit", leaveTestTemp);
  return run;
}

export function leaveTestTemp(): void {
  if (owned === undefined) return;
  if (!heldByOthers(owned.run)) remove(owned.run);
  sweep(owned.root);
}

// Preserve pnpm/Bun global security settings (cooldown, ignore-scripts) under
// the isolated XDG_CONFIG_HOME.
function copyPackageManagers(config: string, userConfig?: string): void {
  const home = homedir();
  const sources: Record<string, string> = {
    pnpm:
      userConfig !== undefined
        ? join(userConfig, "pnpm")
        : process.platform === "darwin"
          ? join(home, "Library", "Preferences", "pnpm")
          : process.platform === "win32"
            ? join(home, "AppData", "Local", "pnpm", "config")
            : join(home, ".config", "pnpm"),
    ".bunfig.toml":
      userConfig !== undefined && existsSync(join(userConfig, ".bunfig.toml"))
        ? join(userConfig, ".bunfig.toml")
        : join(home, ".bunfig.toml"),
  };
  for (const [name, source] of Object.entries(sources)) {
    if (existsSync(source)) {
      cpSync(source, join(config, name), { recursive: true });
    }
  }
}

function joinRun(run: string): boolean {
  try {
    appendFileSync(join(run, "pid"), `\n${process.pid}`);
    return true;
  } catch {
    return false;
  }
}

function claim(root: string, family: string): string {
  // Retry if another run's sweep removes the family folder before mkdtemp.
  for (;;) {
    mkdirSync(join(root, family), { recursive: true });
    try {
      const run = mkdtempSync(join(root, family, "r"));
      writeFileSync(join(run, "pid"), String(process.pid));
      return run;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

function sweep(root: string): void {
  const now = Date.now();
  for (const family of entries(root)) {
    for (const name of entries(join(root, family))) {
      const run = join(root, family, name);
      if (!held(run, now)) remove(run);
    }
    removeIfEmpty(join(root, family));
  }
  removeIfEmpty(root);
}

function pids(run: string): number[] {
  let text = "";
  try {
    text = readFileSync(join(run, "pid"), "utf8");
  } catch {}
  return text
    .split("\n")
    .map(Number)
    .filter((pid) => Number.isInteger(pid) && pid > 0);
}

function held(run: string, now: number): boolean {
  const listed = pids(run);
  if (listed.length > 0) return listed.some(alive);
  try {
    return now - statSync(run).mtimeMs < UNCLAIMED_MS;
  } catch {
    return false;
  }
}

function heldByOthers(run: string): boolean {
  return pids(run).some((pid) => pid !== process.pid && alive(pid));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function remove(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    openUp(path);
    try {
      rmSync(path, { recursive: true, force: true });
    } catch {}
  }
}

function openUp(dir: string): void {
  try {
    chmodSync(dir, 0o700);
  } catch {
    return;
  }
  for (const name of entries(dir)) {
    const child = join(dir, name);
    try {
      if (lstatSync(child).isDirectory()) openUp(child);
    } catch {}
  }
}

function removeIfEmpty(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {}
}

function entries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
