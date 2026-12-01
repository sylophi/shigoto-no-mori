// Use original-fs for rm because Electron's patched fs treats .asar files as
// directories and fails halfway through deleting folders containing an Electron
// app.
import * as NFS from "node:fs";
import * as NodeServices from "@shared/nodeServices";
import { reasonOf } from "@shigomori/engine/platformErrors";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";

const { rm } = (
  (process.getBuiltinModule("original-fs") as typeof NFS | undefined) ?? NFS
).promises;

const remove: FileSystem.FileSystem["remove"] = (path, options) =>
  Effect.tryPromise({
    try: () =>
      rm(path, {
        recursive: options?.recursive ?? false,
        force: options?.force ?? false,
      }),
    catch: (cause) => {
      const error = cause as NodeJS.ErrnoException;
      return PlatformError.systemError({
        _tag: reasonOf(error),
        module: "FileSystem",
        method: "remove",
        pathOrDescriptor: path,
        syscall: error.syscall,
        cause,
      });
    },
  });

const pastAsar = Layer.effect(
  FileSystem.FileSystem,
  Effect.map(
    Effect.service(FileSystem.FileSystem),
    (fs): FileSystem.FileSystem => ({ ...fs, remove }),
  ),
);

export const layer = Layer.provideMerge(pastAsar, NodeServices.layer);
