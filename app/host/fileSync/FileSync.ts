import * as NodeStream from "@effect/platform-node/NodeStream";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { Duplex, PassThrough, type Readable } from "node:stream";

export class FileSyncUnavailableError extends Schema.TaggedError<FileSyncUnavailableError>()(
  "FileSyncUnavailableError",
  {},
) {
  override get message(): string {
    return "mirroring is unavailable on this device (no file-sync engine)";
  }
}

export const isFileSyncUnavailable = Schema.is(FileSyncUnavailableError);

export interface ServeChild {
  readonly stream: Duplex;
  readonly stderr: Readable;
  readonly scope: Scope.Scope;
}

export interface SpawnOptions {
  readonly env: Record<string, string | undefined>;
  readonly stdin: Stream.Stream<Uint8Array, PlatformError.PlatformError>;
}

export class FileSync extends Context.Service<
  FileSync,
  {
    readonly spawn: (
      args: readonly string[],
      options: SpawnOptions,
    ) => Effect.Effect<
      ChildProcessSpawner.ChildProcessHandle,
      FileSyncUnavailableError | PlatformError.PlatformError,
      Scope.Scope
    >;
    readonly serve: (
      root: string,
      dataDir: string,
      until: Effect.Effect<void>,
    ) => Effect.Effect<
      ServeChild,
      FileSyncUnavailableError | PlatformError.PlatformError
    >;
  }
>()("sm/host/FileSync") {}

const make = (binaryPath: () => string | null) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const scope = yield* Effect.scope;

    const spawn = Effect.fn("FileSync.spawn")(function* (
      args: readonly string[],
      options: SpawnOptions,
    ) {
      const binary = binaryPath();
      if (binary === null) return yield* new FileSyncUnavailableError();
      return yield* spawner.spawn(
        ChildProcess.make(binary, [...args], {
          env: options.env,
          extendEnv: true,
          stdin: options.stdin,
          // Prevents a hung child from blocking app quit.
          forceKillAfter: "2 seconds",
        }),
      );
    });

    const serve = Effect.fn("FileSync.serve")(function* (
      root: string,
      dataDir: string,
      until: Effect.Effect<void>,
    ) {
      const child = yield* Scope.fork(scope);
      const close = Scope.close(child, Exit.void);
      const input = new PassThrough();
      const handle = yield* spawn(
        ["serve", "--root", root, "--data-dir", dataDir],
        {
          env: {},
          stdin: NodeStream.fromReadable({
            evaluate: () => input,
            onError: (cause) =>
              PlatformError.systemError({
                _tag: "Unknown",
                module: "FileSync",
                method: "serve",
                cause,
              }),
          }),
        },
      ).pipe(
        Scope.provide(child),
        Effect.onError(() => close),
      );
      const output = yield* NodeStream.toReadable(handle.stdout);
      const stderr = yield* NodeStream.toReadable(handle.stderr);
      yield* until.pipe(Effect.andThen(close), Effect.forkIn(scope));
      return {
        stream: Duplex.from({ readable: output, writable: input }),
        stderr,
        scope: child,
      };
    });

    return FileSync.of({ spawn, serve });
  });

export const layer = (binaryPath: () => string | null) =>
  Layer.effect(FileSync, make(binaryPath));
