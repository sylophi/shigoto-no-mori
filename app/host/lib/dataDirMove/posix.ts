import { cp } from "node:fs/promises";
import * as Effect from "effect/Effect";
import { entryPath, flushFiles, fsStep, synced } from "./files";

// On macOS this flushes past the drive's cache.
const flush = (at: string) => synced(at, "r");

const depth = (folder: string) => folder.split("/").length;

export const posix = {
  // Symlinks (carry-over entries) are copied as links, not followed.
  copyTree: (from: string, to: string) =>
    fsStep(() => cp(from, to, { recursive: true, verbatimSymlinks: true })),

  // Each folder is flushed after what it holds.
  flushTree: Effect.fnUntraced(function* (dir: string) {
    const entries = yield* flushFiles(dir, flush);
    yield* Effect.forEach(
      [
        ...entries.filter((entry) => entry.isDirectory()).map(entryPath),
        dir,
      ].toSorted((a, b) => depth(b) - depth(a)),
      (folder) => fsStep(() => flush(folder)),
      { discard: true },
    );
  }),
};
