import { installingWords } from "@host/lib/Shell";
import { mkdir, rmdir } from "node:fs/promises";
import {
  isSameOrInside,
  trimTrailingSlashes,
} from "@shigomori/contracts/projectPaths";
import { errorMessageOf } from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as DataDirMove from "@shigomori/engine/dataDirMove";
import { byFamily } from "@shigomori/engine/platform";
import { busyRefusal } from "@shared/busy";
import { fsStep } from "./dataDirMove/files";
import { posix } from "./dataDirMove/posix";
import { windows } from "./dataDirMove/windows";
import { EngineChanges, hostCallFailure } from "./Engine";
import * as Scripts from "./Scripts";
import {
  canonicalDataDirName,
  dataDir,
  dataDirPointerPath,
  defaultDataDir,
  expandHome,
  isENOENT,
  legacyDataDirPointerPath,
} from "@shared/paths";

class DataDirMoveError extends Schema.TaggedError<DataDirMoveError>()(
  "DataDirMoveError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

// Refused when the data dir was overridden, since a pointer would then be
// ignored.
export type DataDirPlace = {
  readonly dataDir: string;
  readonly pointerFile: string;
  readonly legacyPointerFile: string | null;
  readonly defaultDataDir: string;
  readonly dataDirName: string;
};

export const sessionPlace = Effect.try({
  try: (): DataDirPlace => ({
    dataDir: dataDir(),
    pointerFile: dataDirPointerPath(),
    legacyPointerFile: legacyDataDirPointerPath(),
    defaultDataDir: defaultDataDir(),
    dataDirName: canonicalDataDirName(),
  }),
  catch: (error) =>
    new DataDirMoveError({
      reason: errorMessageOf(error),
    }),
});

const tree = () => byFamily({ posix, windows });

export const moveDataDir = Effect.fnUntraced(function* <E, R>(
  parentDir: string | undefined,
  opts: {
    readonly place: DataDirPlace;
    // Here, before the rename.
    readonly beforeMove: Effect.Effect<void, E, R>;
    readonly holdUpdater: Effect.Effect<string | null, never, R>;
    readonly killAllScripts: Effect.Effect<void, never, R>;
    // Asked once the move holds the lock, so a move that starts after is
    // refused by it.
    readonly movesUnderWay: Effect.Effect<{
      readonly moving: boolean;
      readonly bringing: ReadonlyArray<string>;
    }>;
    readonly copy?: (
      from: string,
      to: string,
    ) => Effect.Effect<void, unknown, R>;
  },
) {
  const { place } = opts;
  const oldDir = place.dataDir;
  const path = yield* Path.Path;
  const parent =
    parentDir === undefined
      ? path.dirname(place.defaultDataDir)
      : expandHome(parentDir);
  // A relative parent would land the data dir somewhere the user never saw.
  if (!path.isAbsolute(parent)) {
    return yield* new DataDirMoveError({
      reason: `The new parent folder must be an absolute path: ${parentDir}`,
    });
  }
  const newDir = path.join(parent, place.dataDirName);
  const fs = yield* FileSystem.FileSystem;
  const oldReal = yield* fs
    .realPath(oldDir)
    .pipe(Effect.orElseSucceed(() => oldDir));
  const spellings = [trimTrailingSlashes(oldDir), trimTrailingSlashes(oldReal)];
  // A rename would move the link and leave its target where it is.
  const link = yield* fs
    .readLink(trimTrailingSlashes(oldDir))
    .pipe(Effect.option);
  if (Option.isSome(link)) {
    return yield* new DataDirMoveError({
      reason: `The data folder is a link to ${oldReal}. Move that folder instead.`,
    });
  }
  if (spellings.some((dir) => isSameOrInside(newDir, dir))) {
    return yield* new DataDirMoveError({
      reason:
        newDir === oldDir
          ? `The data folder is already at ${oldDir}.`
          : `Can't move the data folder inside itself (${oldDir}).`,
    });
  }
  // In-flight deletes and delegated engine runs are mid-write inside the data
  // dir and can't be safely killed or moved under.
  const scripts = yield* Scripts.Scripts;
  const changes = yield* EngineChanges;
  const refused = busyRefusal({
    ...(yield* scripts.busy),
    runningScripts: 0,
    busyTerminals: 0,
    queuedMoves: 0,
  });
  if (refused !== null) {
    return yield* new DataDirMoveError({ reason: refused });
  }
  yield* fsStep(() => mkdir(parent, { recursive: true }));
  const newReal = path.join(
    yield* fs.realPath(parent).pipe(Effect.orElseSucceed(() => parent)),
    place.dataDirName,
  );

  const ready = Effect.gen(function* () {
    const underWay = yield* opts.movesUnderWay;
    if (underWay.moving) {
      return yield* new DataDirMoveError({
        reason:
          "A worktree is still being sent or brought here. Try again when it finishes.",
      });
    }
    if (underWay.bringing.length > 0) {
      const one = underWay.bringing.length === 1;
      return yield* new DataDirMoveError({
        reason: `${underWay.bringing.join(" and ")} ${one ? "is" : "are"} bringing a worktree from here. Try again when ${one ? "it finishes" : "they finish"}.`,
      });
    }
    yield* fsStep(() =>
      // A non-empty directory is refused, never merged into.
      rmdir(newDir).catch((err: NodeJS.ErrnoException) => {
        if (isENOENT(err)) return;
        if (err.code === "ENOTEMPTY" || err.code === "EEXIST") {
          throw new Error(`${newDir} already exists and is not empty.`);
        }
        throw err;
      }),
    );
    // The last check. Past it, no update check or install starts.
    const updating = yield* opts.holdUpdater;
    if (updating !== null) {
      return yield* new DataDirMoveError({
        reason: `${installingWords(updating)} Move the data folder after the restart.`,
      });
    }
    // Scripts would keep cwds in the old location.
    yield* opts.killAllScripts;
  });

  yield* DataDirMove.moveDataDir(
    {
      from: oldDir,
      spellings,
      to: newDir,
      toReal: newReal,
      pointerFile: place.pointerFile,
      legacyPointerFile: place.legacyPointerFile,
      toDefault: newDir === place.defaultDataDir,
    },
    {
      ready,
      // So no script run lands in a directory mid-move.
      holding: (ids) =>
        changes.hold(
          ids.map((worktreeId) => ({ worktreeId })),
          "move",
        ),
      releasing: opts.beforeMove,
      copy: (from: string, to: string, landsAt: string) =>
        Effect.gen(function* () {
          yield* opts.copy === undefined
            ? DataDirMove.holdingStore(tree().copyTree(from, to, landsAt))
            : opts.copy(from, to);
          yield* tree().flushTree(to);
        }),
    },
  ).pipe(Effect.mapError(hostCallFailure));
});
