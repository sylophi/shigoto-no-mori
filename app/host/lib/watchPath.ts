// `fs.watch` opens its path with a plain open(2) on the calling thread, so a
// path whose open never returns (an external disk held for macOS's Files and
// Folders prompt, a FIFO) stops the host's whole loop. So the path is opened
// first on the thread pool, within a deadline, and watched only once that
// open came back. A held open keeps one of the pool's four threads, which
// every file read and write shares, so at most two opens run at once.
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type { PlatformError } from "effect/PlatformError";
import * as Stream from "effect/Stream";
import { log } from "@shared/log";

const OPEN_WITHIN: Duration.Input = "5 seconds";
const RETRY_EVERY: Duration.Input = "30 seconds";

const opening = new Map<string, Promise<string | null>>();
const OPENS_AT_ONCE = 2;
let underWay = 0;
const turns: Array<() => void> = [];

const turn = (): Promise<void> => {
  if (underWay < OPENS_AT_ONCE) {
    underWay += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => turns.push(resolve));
};

const done = (): void => {
  const next = turns.shift();
  if (next === undefined) underWay -= 1;
  else next();
};

const opened = (path: string): Promise<string | null> => {
  const held = opening.get(path);
  if (held !== undefined) return held;
  const attempt = turn()
    .then(() =>
      open(path, constants.O_RDONLY | constants.O_NONBLOCK).finally(done),
    )
    .then(async (handle) => {
      try {
        const stat = await handle.stat();
        return stat.isDirectory() || stat.isFile()
          ? null
          : "is not a folder or a file";
      } finally {
        await handle.close().catch(() => {});
      }
    })
    .catch(() => null)
    .finally(() => opening.delete(path));
  opening.set(path, attempt);
  return attempt;
};

// Off the startup disk, that is macOS holding it for the Files and Folders
// prompt.
const heldOpen = (path: string): string =>
  path.startsWith("/Volumes/")
    ? "is waiting for permission to read files on a removable or network volume (System Settings, Privacy & Security, Files and Folders)"
    : `did not open within ${Duration.format(Duration.fromInputUnsafe(OPEN_WITHIN))}`;

const unwatchable = (path: string): Effect.Effect<Option.Option<string>> =>
  Effect.promise(() => opened(path)).pipe(
    Effect.timeoutOption(OPEN_WITHIN),
    Effect.map((result) =>
      Option.isNone(result)
        ? Option.some(heldOpen(path))
        : Option.fromNullishOr(result.value),
    ),
  );

export const untilWatchable = (path: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    let waited = false;
    while (true) {
      const reason = yield* unwatchable(path);
      if (Option.isNone(reason)) break;
      if (!waited) {
        log.warn(
          `[watch] ${path} ${reason.value}: not watched for now, trying again every ${Duration.format(Duration.fromInputUnsafe(RETRY_EVERY))}`,
        );
        waited = true;
      }
      yield* Effect.sleep(RETRY_EVERY);
    }
    if (waited) log.info(`[watch] ${path} opens again: watched`);
  });

export const watchPath = (
  fs: FileSystem.FileSystem,
  path: string,
  options?: FileSystem.WatchOptions,
): Stream.Stream<FileSystem.WatchEvent, PlatformError> =>
  Stream.unwrap(untilWatchable(path).pipe(Effect.as(fs.watch(path, options))));
