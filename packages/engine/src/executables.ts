import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { delimiter } from "node:path";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { envVar } from "./environment.ts";
import { byFamily } from "./platform.ts";

export const programFile = (name: string) =>
  name + byFamily({ posix: "", windows: ".exe" });

export const joinSearchPath = (dirs: ReadonlyArray<string>) =>
  dirs.join(delimiter);

const noExtensions = Effect.succeed<ReadonlyArray<string>>([]);
const windowsExtensions = Effect.map(envVar("PATHEXT"), (exts) =>
  exts
    .toLowerCase()
    .split(";")
    .filter((ext) => ext !== ""),
);

export const pathExtensions = () =>
  byFamily({
    posix: noExtensions,
    windows: windowsExtensions,
  });

const hasExtension = (exts: ReadonlyArray<string>, file: string) =>
  exts.some((ext) => file.toLowerCase().endsWith(ext));

// An empty entry is the working directory.
export const candidatesOnPath = Effect.fnUntraced(function* (
  path: Path.Path,
  searched: string,
  name: string,
) {
  const fileNames = [
    name,
    ...(yield* pathExtensions()).map((ext) => `${name}${ext}`),
  ];
  return searched
    .split(delimiter)
    .flatMap((dir) =>
      fileNames.map((fileName) => path.join(dir === "" ? "." : dir, fileName)),
    );
});

export const isRunnable = (file: string, mode: number) => {
  const byMode = Effect.succeed((mode & 0o111) !== 0);
  const byExtension = Effect.map(windowsExtensions, (exts) =>
    hasExtension(exts, file),
  );
  return byFamily({ posix: byMode, windows: byExtension });
};

export const findOn = Effect.fn("findOn")(function* (
  searched: string,
  name: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const exts = yield* pathExtensions();
  const isFile = (candidate: string) =>
    fs.stat(candidate).pipe(
      Effect.map((info) => info.type === "File"),
      Effect.orElseSucceed(() => false),
    );
  for (const candidate of yield* candidatesOnPath(path, searched, name)) {
    // Windows can't stat an app execution alias (a Store app's
    // WindowsApps entry), which still runs.
    const byExtension = Effect.succeed(hasExtension(exts, candidate));
    const runnable =
      (yield* byFamily({
        posix: isFile(candidate),
        windows: byExtension,
      })) &&
      (yield* Effect.tryPromise(() => access(candidate, constants.X_OK)).pipe(
        Effect.isSuccess,
      ));
    if (runnable) return Option.some(candidate);
  }
  return Option.none<string>();
});

export const findExecutable = (name: string) =>
  Effect.flatMap(envVar("PATH"), (searched) => findOn(searched, name));
