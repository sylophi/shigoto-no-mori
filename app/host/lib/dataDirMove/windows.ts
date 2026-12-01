import { chmod, mkdir, readdir, stat } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { callFailureOf } from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";
import * as Entries from "@shigomori/engine/entries";
import { exec } from "@shigomori/engine/processes";
import { flushFiles, fsStep, synced } from "./files";

// Windows flushes a file only through a handle that may write it, so a read-
// only one (git's objects) is made writable for its flush.
const flushFile = async (file: string) => {
  const { mode } = await stat(file);
  if ((mode & 0o200) !== 0) return synced(file, "r+");
  await chmod(file, mode | 0o200);
  try {
    await synced(file, "r+");
  } finally {
    await chmod(file, mode);
  }
};

export const windows = {
  // Into a folder made the user's alone first: copied files take their folder's
  // access, and another drive's root lets every account read them. The user by
  // name, since an elevated move makes Administrators the owner. SQLite's
  // shared-memory index stays behind: it is locked while the store is open and
  // rebuilt from the WAL.
  copyTree: Effect.fnUntraced(function* (
    from: string,
    to: string,
    landsAt: string,
  ) {
    yield* fsStep(() => mkdir(to));
    yield* exec("icacls", [
      to,
      "/inheritance:r",
      "/grant:r",
      `${userInfo().username}:(OI)(CI)F`,
      "*S-1-5-18:(OI)(CI)F",
    ]).pipe(Effect.mapError(callFailureOf));
    const names = yield* fsStep(() => readdir(from));
    yield* Effect.forEach(
      names.filter((name) => name !== "store.db-shm"),
      (name) =>
        Entries.copyEntries(
          join(from, name),
          join(to, name),
          join(landsAt, name),
          true,
        ).pipe(Effect.mapError(callFailureOf)),
      { discard: true },
    );
  }),

  // A folder can't be flushed on Windows.
  flushTree: (dir: string) => Effect.asVoid(flushFiles(dir, flushFile)),
};
