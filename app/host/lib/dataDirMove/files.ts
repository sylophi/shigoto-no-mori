import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { callFailureOf } from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";

export const fsStep = <A>(step: () => Promise<A>) =>
  Effect.tryPromise({ try: step, catch: callFailureOf });

export const synced = async (at: string, flag: "r" | "r+") => {
  const handle = await open(at, flag);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
};

export const entryPath = (entry: {
  readonly parentPath: string;
  readonly name: string;
}) => join(entry.parentPath, entry.name);

export const flushFiles = Effect.fnUntraced(function* (
  dir: string,
  flush: (file: string) => Promise<void>,
) {
  const entries = yield* fsStep(() =>
    readdir(dir, { recursive: true, withFileTypes: true }),
  );
  yield* Effect.forEach(
    entries.filter((entry) => entry.isFile()).map(entryPath),
    (file) => fsStep(() => flush(file)),
    { concurrency: 32, discard: true },
  );
  return entries;
});
