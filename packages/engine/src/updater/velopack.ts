// Update.exe stops every process running from the install, this one among
// them, so it is left to swap once this process exits.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { type Flavor } from "../flavor.ts";
import { type Relaunched, relaunchEnvVars } from "../relaunchEnv.ts";
import type { ReleaseInfo } from "../updateFeed.ts";
import {
  windowsInstallRoot,
  windowsPackageId,
  windowsUpdateExe,
} from "../windowsInstall.ts";
import {
  NotInBundle,
  type Ran,
  StagingFailed,
  SwapFailed,
  type UpdateInput,
} from "./documents.ts";
import type { FilesArea } from "./files.ts";
import type { Installation } from "./installation.ts";

const pruneLeftovers = () => Effect.void;

export const makeVelopack = ({
  flavor,
  files,
}: {
  readonly flavor: Flavor;
  readonly files: FilesArea;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const { download: downloadPath, extract: extractDir } = files.at;
    const { removeAll, makeDirectory, checkDigest } = files;

    const startUpdateExe = Effect.fnUntraced(function* (
      root: string,
      args: ReadonlyArray<string>,
      env: Record<string, string>,
    ) {
      const handle = yield* spawner.spawn(
        ChildProcess.make(path.join(root, "Update.exe"), args, {
          detached: true,
          extendEnv: true,
          env,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
      yield* Effect.asVoid(handle.unref);
    }, Effect.scoped);

    const installed = Effect.fn("Updater.installedVelopack")(function* (
      executable: string,
    ) {
      const resources = path.dirname(executable);
      const found = yield* fs
        .exists(windowsUpdateExe(resources))
        .pipe(Effect.orElseSucceed(() => false));
      if (!found) return yield* new NotInBundle();
      return windowsInstallRoot(resources);
    });

    // Velopack reads the id and version from the name.
    const packageFile = (version: string) =>
      `${windowsPackageId(flavor)}-${version}-full.nupkg`;

    const unpack = Effect.fn("Updater.unpackVelopack")(function* (
      _installed: string,
      release: ReleaseInfo,
      input: UpdateInput,
    ) {
      yield* checkDigest(release, input);
      const candidate = path.join(extractDir, release.version);
      yield* removeAll(extractDir);
      yield* makeDirectory(candidate);
      yield* fs
        .rename(
          downloadPath,
          path.join(candidate, packageFile(release.version)),
        )
        .pipe(
          Effect.mapError(
            (cause) => new StagingFailed({ reason: "extract", cause }),
          ),
        );
      return candidate;
    });

    // The staged copy is cleared as this returns.
    const swap = Effect.fn("Updater.swapVelopack")(function* (
      staged: string,
      root: string,
      version: string,
      pid: number,
      carried: Relaunched | undefined,
    ) {
      const packages = path.join(root, "packages");
      const nupkg = path.join(packages, packageFile(version));
      const from = path.join(staged, packageFile(version));
      yield* Effect.gen(function* () {
        yield* removeAll(packages);
        yield* makeDirectory(packages);
        yield* fs
          .rename(from, nupkg)
          .pipe(Effect.catch(() => fs.copyFile(from, nupkg)));
      }).pipe(
        Effect.mapError(
          (cause) => new SwapFailed({ reason: "move-next-to", cause }),
        ),
      );
      yield* startUpdateExe(
        root,
        [
          "apply",
          "--silent",
          "--waitPid",
          String(pid),
          "--package",
          nupkg,
          ...(carried === undefined ? ["--norestart"] : []),
        ],
        carried === undefined ? {} : relaunchEnvVars(carried),
      ).pipe(
        Effect.mapError(
          (cause) => new SwapFailed({ reason: "install", cause }),
        ),
      );
    });

    // As the shortcuts start it.
    const relaunch = (root: string, carried: Relaunched) =>
      startUpdateExe(root, ["start"], relaunchEnvVars(carried)).pipe(
        Effect.as<Ran>({ ok: true, output: "", cause: undefined }),
        Effect.catch((cause) =>
          Effect.succeed<Ran>({ ok: false, output: "", cause }),
        ),
      );

    return {
      installed,
      pruneLeftovers,
      unpack,
      swap,
      startsAppOnSwap: true,
      relaunch,
    } satisfies Installation;
  });
