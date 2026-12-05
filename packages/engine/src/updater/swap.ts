import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type { Relaunched } from "../relaunchEnv.ts";
import { UpdateInProgress } from "../stagingLock.ts";
import {
  APP_QUIT_TIMEOUT,
  NothingStaged,
  polling,
  type Running,
} from "./documents.ts";
import type { FilesArea } from "./files.ts";
import type { Installation } from "./installation.ts";
import type { StagingArea } from "./staging.ts";

export const makeSwap = ({
  files,
  staging,
  installation,
}: {
  readonly files: FilesArea;
  readonly staging: StagingArea;
  readonly installation: Installation;
}) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const stagedDir = files.at.staged;
    const { lock, staged, clearStaged } = staging;

    // Under the lock, since a stager's prune sweeps the swap's scratch names.
    // The manifest is read once the lock is held, since a stager may have
    // replaced the bundle.
    const installStaged = Effect.fn("Updater.installStaged")(function* (
      installed: string,
      running: Running,
      carried?: Relaunched,
    ) {
      yield* lock.pipe(
        Effect.retry({
          while: (error) => error instanceof UpdateInProgress,
          schedule: polling(APP_QUIT_TIMEOUT),
        }),
      );
      const manifest = yield* staged(running.version);
      if (Option.isNone(manifest)) return yield* new NothingStaged();
      yield* installation.swap(
        path.join(stagedDir, manifest.value.bundleName),
        installed,
        manifest.value.version,
        running.pid,
        carried,
      );
      yield* clearStaged.pipe(Effect.ignore);
      return manifest.value;
    }, Effect.scoped);

    return { installStaged };
  });

export type SwapArea = Effect.Success<ReturnType<typeof makeSwap>>;
