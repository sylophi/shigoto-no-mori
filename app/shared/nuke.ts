// Electron-free, so the headless host and test/nuke.mts drive it too. The
// marker goes last, so a start that dies halfway finds it and deletes
// the rest.
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  lstatSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { DEV_PROFILES_DIR } from "@shared/packaging/appName.mts";
import { byFamily } from "@shigomori/engine/platform";
import {
  dataDir,
  dataDirPointerPath,
  dataDirSource,
  legacyDataDirPointerPath,
} from "@shared/paths";

export const NUKE_MARKER = "nuke.pending";

// A data dir set by SHIGOMORI_DATA_DIR came from no pointer, and the
// flavor's pointer is another instance's then.
export function nukedPaths(logs: string): string[] {
  const pointers =
    dataDirSource() === "env"
      ? []
      : [dataDirPointerPath(), legacyDataDirPointerPath()];
  return [dataDir(), logs, ...pointers.filter((path) => path !== null)];
}

// A folder that won't go says only that it isn't empty, so its entries
// are deleted one by one, each named with why.
function remove(path: string, left: { path: string; why: string }[]): void {
  try {
    rmSync(path, { recursive: true, force: true });
    return;
  } catch (error) {
    let entries: string[] | null = null;
    try {
      if (lstatSync(path).isDirectory()) entries = readdirSync(path);
    } catch {
      // Unreadable: named as it is.
    }
    if (entries === null) {
      left.push({ path, why: reasonOf(error) });
      return;
    }
    const before = left.length;
    for (const entry of entries) remove(join(path, entry), left);
    if (left.length > before) return;
    try {
      rmdirSync(path);
    } catch (folderError) {
      left.push({ path, why: reasonOf(folderError) });
    }
  }
}

const reasonOf = (error: unknown): string =>
  REASONS[Predicate.hasProperty(error, "code") ? String(error.code) : ""] ??
  errorMessageOf(error);

const REASONS: Record<string, string> = {
  EACCES: "permission denied",
  EPERM: "not permitted (a locked file?)",
  EBUSY: "in use",
  EROFS: "on a read-only volume",
};

const NukeMarkerSchema = Schema.Struct({
  paths: Schema.Array(Schema.String),
});
const decodeMarker = Schema.decodeUnknownOption(
  Schema.fromJsonString(NukeMarkerSchema),
);

// Renamed in once on disk: a torn marker would read as naming nothing.
export function writeNukeMarker(
  userData: string,
  paths: readonly string[],
): void {
  const marker = join(userData, NUKE_MARKER);
  const staged = `${marker}.tmp`;
  const fd = openSync(staged, "w");
  try {
    writeSync(fd, JSON.stringify({ paths }));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(staged, marker);
}

const isLockFile = (entry: string) =>
  byFamily({
    posix: entry.startsWith("Singleton"),
    windows: entry === "lockfile",
  });

// The lock's files stay, since this process holds the lock, and so do the
// dev profiles nested in userData. An unreadable marker deletes nothing
// and stays: half a nuke would be no install at all.
export function finishPendingNuke(userData: string): {
  readonly left: readonly { readonly path: string; readonly why: string }[];
} | null {
  const marker = join(userData, NUKE_MARKER);
  if (!existsSync(marker)) return null;
  const decoded = decodeMarker(readFileSync(marker, "utf8"));
  if (Option.isNone(decoded)) {
    console.warn(`[nuke] ${marker} can't be read, so nothing was deleted`);
    return null;
  }
  const left: { path: string; why: string }[] = [];
  for (const path of decoded.value.paths) remove(path, left);
  for (const entry of readdirSync(userData)) {
    if (
      entry === NUKE_MARKER ||
      entry === DEV_PROFILES_DIR ||
      isLockFile(entry)
    ) {
      continue;
    }
    remove(join(userData, entry), left);
  }
  if (left.length === 0) rmSync(marker, { force: true });
  return { left };
}
