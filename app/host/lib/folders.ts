import { access, readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { callFailureOf } from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { byFamily, byPlatform } from "@shigomori/engine/platform";
import { home, toAbsolute } from "@shared/paths";

async function listDirectory(path: string) {
  const absolute = toAbsolute(path);

  const entries = await readdir(absolute, { withFileTypes: true });
  const dirs = entries.filter(
    (e) => e.isDirectory() && !e.name.startsWith("."),
  );
  const checked = await Promise.all(
    dirs.map(async (e) => {
      try {
        await access(join(absolute, e.name, ".git"));
        return { name: e.name, isGitRepo: true };
      } catch {
        return { name: e.name, isGitRepo: false };
      }
    }),
  );
  const result = checked.toSorted((a, b) => a.name.localeCompare(b.name));

  return { path: absolute, entries: result };
}

async function presentDrives() {
  const roots = Array.from(
    { length: 26 },
    (_, i) => `${String.fromCharCode(65 + i)}:`,
  );
  const present = await Promise.all(
    roots.map((root) =>
      access(`${root}/`).then(
        () => true,
        () => false,
      ),
    ),
  );
  return roots.filter((_, i) => present[i]);
}

async function listDrives() {
  const drives = await presentDrives();
  return {
    path: "/",
    entries: drives.map((name) => ({ name, isGitRepo: false })),
  };
}

// Windows has a root per drive, so a browse up from one lists them all under
// "/".
export const listFolder = (path: string) =>
  Effect.tryPromise({
    try: () =>
      byFamily({
        posix: listDirectory,
        windows: (at: string) =>
          at === "/" ? listDrives() : listDirectory(at),
      })(path),
    catch: callFailureOf,
  });

const MOUNT_LINE = / on (.+) \(([^()]*)\)$/;

// Not the ones Finder hides, like Recovery (nobrowse).
const macVolumes = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const output = yield* spawner.string(ChildProcess.make("mount"));
  return output.split("\n").flatMap((line) => {
    const [, path = "", options = ""] = MOUNT_LINE.exec(line) ?? [];
    const shown =
      path.startsWith("/Volumes/") &&
      !options.split(/,\s*/).includes("nobrowse");
    return shown ? [{ name: basename(path), path }] : [];
  });
});

// /proc/self/mounts writes a space, tab, newline or backslash as an octal
// escape.
const linuxVolumes = Effect.tryPromise(() =>
  readFile("/proc/self/mounts", "utf8"),
).pipe(
  Effect.map((table) =>
    table.split("\n").flatMap((line) => {
      const path = (line.split(" ")[1] ?? "").replace(
        /\\([0-7]{3})/g,
        (_, code: string) => String.fromCharCode(Number.parseInt(code, 8)),
      );
      return path.startsWith("/media/") || path.startsWith("/run/media/")
        ? [{ name: basename(path), path }]
        : [];
    }),
  ),
);

// Windows leaves out the home's drive, as a Mac's boot volume isn't among its
// mounts under /Volumes.
export const listVolumes = byPlatform({
  darwin: macVolumes,
  linux: linuxVolumes,
  win32: Effect.promise(presentDrives).pipe(
    Effect.map((drives) =>
      drives
        .filter((name) => !home().startsWith(name))
        .map((name) => ({ name, path: `${name}/` })),
    ),
  ),
}).pipe(Effect.mapError(callFailureOf));
