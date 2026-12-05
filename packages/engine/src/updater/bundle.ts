import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as NativeFs from "../NativeFs.ts";
import { openEnvArgs, type Relaunched } from "../relaunchEnv.ts";
import type { ReleaseInfo } from "../updateFeed.ts";
import {
  NotInBundle,
  type Running,
  SignatureRejected,
  StagingFailed,
  SwapFailed,
  type UpdateInput,
  asideName,
  bundleOfBinary,
  bundleVersionArgs,
  incomingName,
  isAsideName,
  isIncomingName,
  mayUpdate,
  report,
} from "./documents.ts";
import type { FilesArea } from "./files.ts";
import type { Installation } from "./installation.ts";
import type { SignaturesArea } from "./signatures.ts";
import { isDirectory } from "../entries.ts";

export const makeBundle = ({
  files,
  signatures,
}: {
  readonly files: FilesArea;
  readonly signatures: SignaturesArea;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { download: downloadPath, extract: extractDir } = files.at;
    const { removeAll, prune, run, makeDirectory } = files;
    const { signerOf, anchorOf, verify } = signatures;
    const nativeFs = yield* Effect.serviceOption(NativeFs.NativeFs);

    // Anything else refuses, so a stray copy never swaps /Applications.
    const installed = Effect.fn("Updater.installedBundle")(function* (
      executable: string,
    ) {
      const resolved = yield* fs
        .realPath(executable)
        .pipe(Effect.orElseSucceed(() => executable));
      const bundle = bundleOfBinary(path, resolved);
      if (Option.isNone(bundle)) return yield* new NotInBundle();
      return bundle.value;
    });

    // Only while the target exists: a crash between the swap's two renames
    // leaves the aside as the only copy of the app.
    const pruneLeftovers = Effect.fn("Updater.pruneBundleLeftovers")(function* (
      target: string,
    ) {
      if (Option.isNone(yield* fs.stat(target).pipe(Effect.option))) return;
      const dir = path.dirname(target);
      const base = path.basename(target);
      const names = yield* fs
        .readDirectory(dir)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const name of names) {
        if (isAsideName(base, name) || isIncomingName(base, name)) {
          yield* prune(path.join(dir, name));
        }
      }
    });

    const isRealDirectory = (target: string) =>
      Effect.gen(function* () {
        if (Option.isSome(yield* fs.readLink(target).pipe(Effect.option))) {
          return false;
        }
        return yield* isDirectory(fs, target);
      });

    // Found rather than named, so renaming the app doesn't strand old installs.
    const extractedBundle = Effect.gen(function* () {
      const names = yield* fs
        .readDirectory(extractDir)
        .pipe(
          Effect.mapError(
            (cause) =>
              new StagingFailed({ reason: "read", path: extractDir, cause }),
          ),
        );
      const bundles: string[] = [];
      for (const name of names.toSorted()) {
        const entry = path.join(extractDir, name);
        if (name.endsWith(".app") && (yield* isRealDirectory(entry))) {
          bundles.push(entry);
        }
      }
      const [bundle] = bundles;
      if (bundle === undefined || bundles.length !== 1) {
        return yield* new StagingFailed({
          reason: "bundles",
          count: bundles.length,
        });
      }
      return bundle;
    });

    const bundleVersion = (bundle: string) =>
      Effect.map(
        run(
          "plutil",
          bundleVersionArgs(path.join(bundle, "Contents", "Info.plist")),
          "stdout",
        ),
        (read) => (read.ok ? read.output.trim() : ""),
      );

    // A feed that serves an older release of ours under a newer name gets
    // nothing.
    const offeredBundle = (bundle: string, release: string, running: Running) =>
      Effect.gen(function* () {
        const version = yield* bundleVersion(bundle);
        if (version !== release) {
          return yield* new SignatureRejected({
            reason: "other-version",
            bundle,
            version,
          });
        }
        if (!mayUpdate(version, running.version)) {
          return yield* new SignatureRejected({
            reason: "not-newer",
            bundle,
            version,
          });
        }
      });

    const unpack = Effect.fn("Updater.unpackBundle")(function* (
      bundle: string,
      release: ReleaseInfo,
      input: UpdateInput,
    ) {
      yield* removeAll(extractDir);
      yield* makeDirectory(extractDir);
      // ditto keeps the resource forks and xattrs the signature covers, which
      // a plain unzip can quietly break.
      const extracted = yield* run("ditto", [
        "-x",
        "-k",
        downloadPath,
        extractDir,
      ]);
      if (!extracted.ok) {
        return yield* new StagingFailed({
          reason: "extract",
          cause: new Error(extracted.output.trim()),
        });
      }
      yield* fs.remove(downloadPath).pipe(Effect.ignore);
      const candidate = yield* extractedBundle;
      // A quarantine flag would translocate the app or prompt on relaunch.
      // It isn't part of the signature, so this is best effort.
      yield* run("xattr", ["-dr", "com.apple.quarantine", candidate]);

      yield* report(input, { phase: "verifying", version: release.version });
      yield* verify(yield* anchorOf(bundle), candidate).pipe(
        Effect.andThen(
          offeredBundle(candidate, release.version, input.running),
        ),
        Effect.tapError(() => prune(extractDir)),
      );
      return candidate;
    });

    // Ordered so every crash point is recoverable. The running terminal binary
    // may live inside the target, so every step is a rename or an unlink,
    // never a write in place.
    const swap = Effect.fn("Updater.swap")(function* (
      staged: string,
      target: string,
      _version: string,
      pid: number,
    ) {
      const dir = path.dirname(target);
      const base = path.basename(target);
      const incoming = path.join(dir, incomingName(base, pid));
      yield* removeAll(incoming);
      const moved = yield* fs.rename(staged, incoming).pipe(Effect.result);
      if (Result.isFailure(moved)) {
        // Another volume (SHIGOMORI_DATA_DIR can point anywhere).
        const copied = yield* run("ditto", [staged, incoming]);
        if (!copied.ok) {
          yield* prune(incoming);
          return yield* new SwapFailed({
            reason: "move-next-to",
            cause: new Error(copied.output.trim()),
          });
        }
        yield* prune(staged);
      }
      // Again against the installed app as it is now: another install may
      // have changed it or moved past the staged release since staging.
      yield* verify(
        { bundle: target, signer: signerOf(target) },
        incoming,
      ).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            const version = yield* bundleVersion(incoming);
            if (!mayUpdate(version, yield* bundleVersion(target))) {
              return yield* new SignatureRejected({
                reason: "not-newer",
                bundle: incoming,
                version,
              });
            }
          }),
        ),
        Effect.tapError(() => prune(incoming)),
      );
      const aside = path.join(dir, asideName(base, pid));
      yield* removeAll(aside);
      // An atomic exchange never leaves the target without an app, even on a
      // crash.
      if (Option.isSome(nativeFs)) {
        const version = yield* bundleVersion(incoming).pipe(Effect.option);
        const exchanged = yield* nativeFs.value
          .exchange({ a: incoming, b: target })
          .pipe(
            Effect.map((line) => !NativeFs.isFailed(line)),
            Effect.orElseSucceed(() => false),
          );
        // A helper that failed after its call may still have made the exchange.
        const landed =
          exchanged ||
          (Option.isSome(version) &&
            Option.contains(
              yield* bundleVersion(target).pipe(Effect.option),
              version.value,
            ));
        if (landed) return yield* prune(incoming);
      }
      // An interruption between the two renames would leave no app at the
      // target.
      yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const setAside = yield* fs.rename(target, aside).pipe(Effect.result);
          if (Result.isFailure(setAside)) {
            yield* prune(incoming);
            return yield* new SwapFailed({
              reason: "move-aside",
              cause: setAside.failure,
            });
          }
          const renamedIn = yield* fs
            .rename(incoming, target)
            .pipe(Effect.result);
          if (Result.isFailure(renamedIn)) {
            const restored = yield* fs
              .rename(aside, target)
              .pipe(Effect.result);
            yield* prune(incoming);
            return yield* Result.isFailure(restored)
              ? new SwapFailed({
                  reason: "rollback",
                  aside,
                  cause: renamedIn.failure,
                  rollbackCause: restored.failure,
                })
              : new SwapFailed({ reason: "install", cause: renamedIn.failure });
          }
        }),
      );
      yield* prune(aside);
    });

    // By path: a bundle id could still resolve to the aside bundle just
    // deleted.
    const relaunch = (bundle: string, carried: Relaunched) =>
      run("open", [...openEnvArgs(carried), bundle]);

    return {
      installed,
      pruneLeftovers,
      unpack,
      swap,
      startsAppOnSwap: false,
      relaunch,
    } satisfies Installation;
  });
