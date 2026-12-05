import type { StagedManifest } from "@shigomori/contracts/schemas/runtime";
import { StagedManifestSchema } from "@shigomori/contracts/schemas/runtime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ProcessTable from "../ProcessTable.ts";
import { isDirectory } from "../entries.ts";
import {
  acquireStagingLock,
  StagingLockUnavailable,
  UpdateInProgress,
} from "../stagingLock.ts";
import {
  deadlineIn,
  DOWNLOAD_TIMEOUT,
  DownloadFailed,
  type Running,
  StagingFailed,
  type UpdateInput,
  discard,
  feedRequest,
  mayUpdate,
  report,
  within,
} from "./documents.ts";
import type { FilesArea } from "./files.ts";
import type { FeedsArea } from "./feeds.ts";
import type { Installation } from "./installation.ts";

export const makeStaging = ({
  files,
  feeds,
  installation,
}: {
  readonly files: FilesArea;
  readonly feeds: FeedsArea;
  readonly installation: Installation;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const processTable = yield* ProcessTable.ProcessTable;
    const path = yield* Path.Path;
    const {
      updates: updatesDir,
      staged: stagedDir,
      manifest: manifestPath,
      stagingLock: lockPath,
      download: downloadPath,
      extract: extractDir,
    } = files.at;
    const { removeAll, prune, makeDirectory, readShared, writeShared } = files;
    const { send, queryFeed } = feeds;
    const lock = acquireStagingLock(lockPath).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(ProcessTable.ProcessTable, processTable),
      Effect.provideService(Path.Path, path),
      Effect.mapError((error) =>
        error instanceof UpdateInProgress ||
        error instanceof StagingLockUnavailable
          ? error
          : new StagingFailed({
              reason: "directory",
              path: updatesDir,
              cause: error,
            }),
      ),
    );

    const readManifest = Effect.gen(function* () {
      const manifest = yield* readShared(
        manifestPath,
        Schema.decodeUnknownOption(StagedManifestSchema),
      );
      if (Option.isNone(manifest)) return Option.none<StagedManifest>();
      return (yield* isDirectory(
        fs,
        path.join(stagedDir, manifest.value.bundleName),
      ))
        ? manifest
        : Option.none<StagedManifest>();
    });

    // An older or the same one is what a manual install or a crash between
    // the swap and its cleanup left, and one past the next major's first
    // minor line what a build from before that rule staged.
    const staged = Effect.fn("Updater.staged")(function* (version: string) {
      return Option.filter(yield* readManifest, (manifest) =>
        mayUpdate(manifest.version, version),
      );
    });

    const clearStaged = removeAll(stagedDir);

    const pruneLeftovers = Effect.fn("Updater.pruneLeftovers")(function* (
      installed: string,
    ) {
      yield* prune(downloadPath);
      yield* prune(extractDir);
      yield* installation.pruneLeftovers(installed);
    });

    const download = Effect.fn("Updater.download")(function* (
      url: string,
      running: Running,
    ) {
      const deadline = yield* deadlineIn(DOWNLOAD_TIMEOUT);
      const response = yield* send(
        feedRequest(url, running),
        deadline,
        (cause) => new DownloadFailed({ reason: "unreachable", cause }),
      );
      if (response.status !== 200) {
        yield* discard(response, deadline);
        return yield* new DownloadFailed({
          reason: "status",
          status: response.status,
        });
      }
      // A failed close is a defect in its scope, so it is caught here.
      const written = Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(downloadPath, { flag: "w" }).pipe(
            Effect.mapError(
              (cause) =>
                new DownloadFailed({
                  reason: "create",
                  path: downloadPath,
                  cause,
                }),
            ),
          );
          yield* within(
            Stream.runForEach(response.stream, (chunk) => file.writeAll(chunk)),
            deadline,
          ).pipe(
            Effect.mapError(
              (cause) => new DownloadFailed({ reason: "interrupted", cause }),
            ),
          );
          yield* file.sync.pipe(
            Effect.mapError(
              (cause) => new DownloadFailed({ reason: "finish", cause }),
            ),
          );
        }),
      ).pipe(
        Effect.catchDefect((cause) =>
          Effect.fail(new DownloadFailed({ reason: "finish", cause })),
        ),
      );
      yield* written.pipe(Effect.tapError(() => prune(downloadPath)));
    });

    // Under the lock, so a concurrent stager never sees another's
    // half-written files or deletes them.
    const stageUpdate = Effect.fn("Updater.stageUpdate")(function* (
      installed: string,
      input: UpdateInput,
    ) {
      const { running } = input;
      yield* lock;
      yield* pruneLeftovers(installed);
      const { release, confirmed } = yield* queryFeed(input);
      if (release === undefined) {
        // A boot after an install can find its own version still staged.
        // Only a confirmed answer clears it, as the kept release list can lag
        // a release an earlier run staged.
        if (confirmed) {
          const offered = yield* staged(running.version);
          yield* Option.isSome(offered)
            ? clearStaged
            : clearStaged.pipe(Effect.ignore);
          return Option.none<StagedManifest>();
        }
        return yield* staged(running.version);
      }
      const existing = yield* readManifest;
      if (
        Option.isSome(existing) &&
        existing.value.version === release.version
      ) {
        return existing;
      }

      // A failed download never costs the update already staged.
      yield* report(input, { phase: "downloading", version: release.version });
      yield* download(release.url, running);
      const candidate = yield* installation.unpack(installed, release, input);
      yield* clearStaged;
      yield* makeDirectory(stagedDir);
      const name = path.basename(candidate);
      yield* fs
        .rename(candidate, path.join(stagedDir, name))
        .pipe(
          Effect.mapError(
            (cause) => new StagingFailed({ reason: "stage", cause }),
          ),
        );
      yield* prune(extractDir);
      // Empty fields left out, as Go's omitempty does.
      const manifest: StagedManifest = {
        version: release.version,
        bundleName: name,
        ...(release.notes === "" ? {} : { notes: release.notes }),
        ...(release.releaseDate === ""
          ? {}
          : { releaseDate: release.releaseDate }),
      };
      yield* writeShared(
        manifestPath,
        `${JSON.stringify(manifest, null, 2)}\n`,
        running.pid,
      ).pipe(
        Effect.mapError(
          (cause) => new StagingFailed({ reason: "manifest", cause }),
        ),
      );
      return Option.some(manifest);
    }, Effect.scoped);

    return {
      lock,
      readManifest,
      staged,
      clearStaged,
      stageUpdate,
    };
  });

export type StagingArea = Effect.Success<ReturnType<typeof makeStaging>>;
