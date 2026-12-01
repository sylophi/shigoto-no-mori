// Found once at launch and answered from memory after, since much of the
// host reads it synchronously. The app must never put SHIGOMORI_DATA_DIR
// into a child's environment: a `dev` script run from the packaged app
// would boot the dev build on real data.
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import * as NodeServices from "@shared/nodeServices";
import type { DataDirSource } from "@shigomori/engine/Paths";
import {
  canonicalPath,
  expandHomeAt,
  join,
  realpath,
  resolve,
} from "@shigomori/engine/canonicalPath";
import * as Paths from "@shigomori/engine/Paths";
import type { Flavor } from "@shigomori/engine/flavor";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

type Found = {
  readonly dataDir: string;
  readonly source: DataDirSource;
  readonly dataDirName: string;
  readonly defaultDataDir: string;
  readonly pointer: string | null;
  // Null under initDataDirAt, which has no pointer to write.
  readonly pointerFiles: {
    readonly pointer: string;
    readonly legacy: string | null;
  } | null;
};

let found: Found | null = null;

export const resolvePaths = (flavor: Flavor) =>
  Effect.runPromise(
    Effect.service(Paths.Paths).pipe(
      Effect.provide(
        Paths.layer(flavor).pipe(Layer.provide(NodeServices.layer)),
      ),
    ),
  );

// Refuses a second call so a stray re-init can't flip the path under
// live callers.
export async function initDataDir(flavor: Flavor): Promise<void> {
  if (found !== null) throw new Error("dataDir already initialized");
  const paths = await resolvePaths(flavor);
  found = {
    dataDir: paths.dataDir,
    source: paths.dataDirSource,
    dataDirName: paths.dataDirName,
    defaultDataDir: paths.defaultDataDir,
    pointer: Option.match(paths.pointer, {
      onNone: () => null,
      onSome: (pointer) => pointer.file,
    }),
    pointerFiles: {
      pointer: paths.pointerFile,
      legacy: paths.legacyPointerFile,
    },
  };
}

// For the proofs, which sandbox the data dir without a flavor.
export function initDataDirAt(dir: string): void {
  if (found !== null) throw new Error("dataDir already initialized");
  found = {
    dataDir: dir,
    source: "env",
    dataDirName: ".sm",
    defaultDataDir: join(home(), ".sm"),
    pointer: null,
    pointerFiles: null,
  };
}

function current(): Found {
  if (found === null) {
    throw new Error("dataDir not initialized: call initDataDir at launch");
  }
  return found;
}

export function dataDir(): string {
  return current().dataDir;
}

// None where resolving links spells it the same or it can't be read.
export function dataDirReal(): string | undefined {
  const dir = dataDir();
  try {
    const real = realpath(dir);
    return real === resolve(dir) ? undefined : real;
  } catch {
    return undefined;
  }
}

export function dataDirSource(): DataDirSource {
  return current().source;
}

export function dataDirPointerRead(): string | null {
  return current().pointer;
}

export function canonicalDataDirName(): string {
  return current().dataDirName;
}

export function defaultDataDir(): string {
  return current().defaultDataDir;
}

// Refused when the data dir was overridden, since a pointer would then
// be ignored.
function pointerFiles(): NonNullable<Found["pointerFiles"]> {
  const { pointerFiles: files, source } = current();
  if (files === null || source === "env") {
    throw new Error(
      "The data folder can't be moved in this session: the data dir " +
        "was overridden (SHIGOMORI_DATA_DIR) or set without a flavor.",
    );
  }
  return files;
}

export function dataDirPointerPath(): string {
  return pointerFiles().pointer;
}

export function legacyDataDirPointerPath(): string | null {
  return pointerFiles().legacy;
}

// The account's home where HOME is unset. Paths.home reads the variable
// alone.
export function home(): string {
  return canonicalPath(homedir());
}

export function expandHome(path: string): string {
  return expandHomeAt(home(), path);
}

export function toAbsolute(path: string): string {
  const expanded = expandHome(path);
  return isAbsolute(expanded) ? expanded : resolve(expanded);
}

export function isENOENT(error: unknown): boolean {
  return (
    error instanceof Error && (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}
