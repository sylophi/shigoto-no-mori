import { isSameOrInside } from "@shigomori/contracts/projectPaths";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Types from "effect/Types";
import { DataDirLock } from "./DataDirLock.ts";
import { byFamily } from "./platform.ts";
import { dirtyRef } from "./Dirty.ts";
import {
  JOURNAL,
  type Journal,
  JournalJson,
  retired,
  retireStore,
  reviveStore,
  writeJournal,
} from "./dataDirMoveJournal.ts";
import * as Git from "./Git.ts";
import * as Paths from "./Paths.ts";
import * as Registry from "./Registry.ts";
import { worktreeIdFromPath } from "./worktreeLayout.ts";
import * as Worktrees from "./Worktrees.ts";

type Entry = Types.Mutable<Journal["moved"][number]>;

// Temporarily revives the store inside one transaction so other connections
// never see it writable.
const asMoveOwner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql.withTransaction(
      reviveStore.pipe(
        Effect.andThen(effect),
        Effect.tap(() => retireStore),
      ),
    ),
  );

const projectOf = (projectId: string) =>
  Effect.flatMap(Registry.Registry, (registry) =>
    Effect.flatMap(registry.listed, (projects) =>
      Effect.fromNullishOr(projects.find(({ id }) => id === projectId)),
    ),
  );

export const rekeyForward = (entry: Entry) =>
  Effect.gen(function* () {
    const project = yield* projectOf(entry.projectId);
    yield* asMoveOwner(
      (yield* Worktrees.Worktrees).rekey(
        project,
        worktreeIdFromPath(entry.oldPath),
        entry.newPath,
        { expect: entry.capture, fromPath: entry.oldPath },
      ),
    );
  });

const rekeyBack = (entry: Entry) =>
  Effect.gen(function* () {
    const project = yield* projectOf(entry.projectId);
    yield* asMoveOwner(
      (yield* Worktrees.Worktrees).rekey(
        project,
        worktreeIdFromPath(entry.newPath),
        entry.oldPath,
        { expect: entry.capture, back: true, fromPath: entry.newPath },
      ),
    );
  });

export const keptUnderNewId = (entry: {
  readonly projectId: string;
  readonly newPath: string;
}) =>
  Effect.gen(function* () {
    const project = yield* projectOf(entry.projectId);
    return yield* (yield* Worktrees.Worktrees).keptUnder(
      project,
      worktreeIdFromPath(entry.newPath),
    );
  });

const ownJournalAt = (dir: string, journal: Journal) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return yield* fs.readFileString(path.join(dir, JOURNAL)).pipe(
      Effect.map((text) => {
        const found = Schema.decodeOption(JournalJson)(text);
        if (Option.isNone(found)) return "unknown" as const;
        return found.value.from === journal.from &&
          found.value.partial === journal.partial
          ? ("ours" as const)
          : ("not" as const);
      }),
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed("not" as const),
      ),
      Effect.orElseSucceed(() => "unknown" as const),
    );
  });

// Remove the journal last so an interrupted delete still identifies this copy
// on retry.
const removeOwnCopy = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* fs.readDirectory(dir);
    yield* Effect.forEach(
      entries.filter((entry) => entry !== JOURNAL),
      (entry) =>
        fs.remove(path.join(dir, entry), { recursive: true, force: true }),
      { discard: true },
    );
    yield* fs.remove(dir, { recursive: true, force: true });
  });

const settled = <A, E, R>(
  step: Effect.Effect<A, E, R>,
  what: string,
  doing: "undoing" | "finishing",
) =>
  step.pipe(
    Effect.as(true),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logWarning(
          `[data] ${doing} a data-folder move, ${what} failed, so the journal is kept for the next start`,
          cause,
        ),
        false,
      ),
    ),
  );

// When settle is false, only repair git links because the caller's store still
// points at the old folder.
export const finishMove = (
  journal: Journal,
  at: string,
  options: { readonly settle: boolean },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const git = yield* Git.Git;
    let cleaned = true;
    if (options.settle) {
      const owner =
        journal.partial === null ||
        path.resolve(journal.from) === path.resolve(at)
          ? ("not" as const)
          : yield* ownJournalAt(journal.from, journal);
      if (owner === "unknown") {
        yield* Effect.logWarning(
          `[data] finishing a data-folder move, whether ${journal.from} is its old copy can't be read, so the journal is kept for the next start`,
        );
      }
      cleaned =
        owner === "not" ||
        (owner === "ours" &&
          (yield* settled(
            removeOwnCopy(journal.from),
            "removing the old copy",
            "finishing",
          )));
    }
    const repairs = new Map<string, Set<string>>();
    for (const m of journal.moved) {
      repairs.set(
        m.projectId,
        (repairs.get(m.projectId) ?? new Set()).add(m.newPath),
      );
    }
    const listed = yield* Effect.flatMap(Registry.Registry, (r) => r.listed);
    const worktrees = yield* Worktrees.Worktrees;
    const present = (folder: string) =>
      fs.exists(folder).pipe(Effect.orElseSucceed(() => true));
    const repaired = yield* Effect.forEach(
      listed,
      (project) =>
        Effect.gen(function* () {
          if (!(yield* present(project.path))) return;
          const found = yield* worktrees.identities(project);
          const paths = repairs.get(project.id) ?? new Set<string>();
          for (const one of found) {
            if (!one.isPrimary && isSameOrInside(one.path, journal.from)) {
              paths.add(path.join(at, path.relative(journal.from, one.path)));
            }
          }
          // git lists manually deleted worktrees until pruned and fails the
          // whole repair on them.
          const there = yield* Effect.filter(paths, present);
          if (there.length === 0) return;
          yield* git.run(project.path, ["worktree", "repair", ...there]);
        }),
      { discard: true },
    ).pipe((repair) => settled(repair, "a moved worktree's link", "finishing"));
    // Port-pool leases require the new layout to treat moved worktrees as
    // managed.
    if (options.settle && repaired) {
      yield* Effect.forEach(
        listed,
        (project) =>
          Effect.gen(function* () {
            const found = yield* worktrees.identities(project);
            const from = new Map(
              found.flatMap((one) =>
                !one.isPrimary && isSameOrInside(one.path, at)
                  ? [
                      [
                        one.path,
                        path.join(journal.from, path.relative(at, one.path)),
                      ] as const,
                    ]
                  : [],
              ),
            );
            for (const entry of journal.moved) {
              if (entry.projectId === project.id) {
                from.set(entry.newPath, entry.oldPath);
              }
            }
            for (const one of found) {
              const oldPath = from.get(one.path);
              if (oldPath !== undefined) {
                yield* worktrees.carryLease(oldPath, one);
              }
            }
          }).pipe(Effect.ignore),
        { discard: true },
      );
    }
    if (!(options.settle && cleaned && repaired)) return;
    yield* letGo(path.join(at, JOURNAL), "finishing");
  });

// Remove the journal first. A crash before reviving leaves a retired store that
// the next settle fixes.
const letGo = (file: string, doing: "undoing" | "finishing") =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (
      yield* settled(
        fs.remove(file, { force: true }),
        "removing the journal",
        doing,
      )
    ) {
      yield* settled(reviveStore, "letting the store write", doing);
    }
  });

const undoMove = (journal: Journal, at: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(at, JOURNAL);
    const entries: Array<Entry> = journal.moved.map((entry) => ({ ...entry }));
    let rekeyed = true;
    for (const entry of entries.toReversed()) {
      const state = entry.state;
      if (state === "returned") continue;
      const back = Effect.gen(function* () {
        // A planned entry may have been re-keyed before a crash wrote its mark.
        // Anything under its new id is ours because preflight verified it
        // empty.
        if (state === "planned" && !(yield* keptUnderNewId(entry))) return;
        yield* rekeyBack(entry);
        entry.state = "returned";
        yield* writeJournal(file, { ...journal, moved: entries });
      });
      rekeyed = (yield* settled(back, "the re-key back", "undoing")) && rekeyed;
    }
    let removed = true;
    if (journal.partial !== null) {
      removed = yield* settled(
        fs.remove(journal.partial, { recursive: true, force: true }),
        "removing the partial copy",
        "undoing",
      );
      const landed =
        path.resolve(journal.to) === path.resolve(at)
          ? ("not" as const)
          : yield* ownJournalAt(journal.to, journal);
      if (landed === "ours") {
        removed =
          (yield* settled(
            removeOwnCopy(journal.to),
            "removing the landed copy",
            "undoing",
          )) && removed;
      } else if (landed === "unknown") {
        yield* Effect.logWarning(
          `[data] undoing a data-folder move, whether ${journal.to} is its copy can't be read, so the journal is kept for the next start`,
        );
        removed = false;
      }
    }
    if (rekeyed && removed) yield* letGo(file, "undoing");
  });

export const resumeDataDirMove = (at: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(at, JOURNAL);
    const now = path.resolve(yield* (yield* Paths.Paths).current);
    if (now !== path.resolve(at)) {
      return yield* Effect.logWarning(
        `[data] the data folder is at ${now} now, so what a move left at ${at} is left for a start there`,
      );
    }
    const text = yield* fs.readFileString(file).pipe(
      Effect.asSome,
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
      Effect.orElseSucceed(() => Option.some("")),
    );
    if (Option.isNone(text)) {
      if (yield* retired) {
        yield* settled(reviveStore, "letting the store write", "undoing");
      }
      return;
    }
    const journal = Schema.decodeOption(JournalJson)(text.value);
    // Keep an unreadable journal because it may be the only record of a partial
    // move.
    if (Option.isNone(journal)) {
      return yield* Effect.logWarning(
        `[data] a move journal at ${file} can't be read, kept for a look`,
      );
    }
    if (path.resolve(journal.value.to) === now) {
      yield* Effect.logInfo(
        `[data] finishing the move from ${journal.value.from}`,
      );
      return yield* finishMove(journal.value, at, { settle: true });
    }
    yield* Effect.logInfo(`[data] undoing the move to ${journal.value.to}`);
    yield* undoMove(journal.value, at);
  });

class EarlierMoveUnfinished extends Schema.TaggedError<EarlierMoveUnfinished>()(
  "EarlierMoveUnfinished",
  {},
) {
  override get message(): string {
    return (
      "An earlier move of the data folder isn't finished or undone yet. " +
      "It's tried again at every start; see the log for what stops it."
    );
  }
}

class ProjectInsideDataDir extends Schema.TaggedError<ProjectInsideDataDir>()(
  "ProjectInsideDataDir",
  { project: Schema.String, from: Schema.String },
) {
  override get message(): string {
    return `Refusing to move: project "${this.project}" lives inside ${this.from} and would be moved with it. Move the repository out first.`;
  }
}

class ProjectUnlisted extends Schema.TaggedError<ProjectUnlisted>()(
  "ProjectUnlisted",
  { project: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Couldn't list the worktrees of "${this.project}", so what they keep couldn't follow them. Try again.`;
  }
}

class KeptUnderNewId extends Schema.TaggedError<KeptUnderNewId>()(
  "KeptUnderNewId",
  { oldPath: Schema.String, newPath: Schema.String },
) {
  override get message(): string {
    return `Something is still kept for a worktree that was once at ${this.newPath}, so ${this.oldPath} can't take its place there. Move the data folder somewhere else.`;
  }
}

// No-op UPDATE acquires SQLite's write lock for the copy so concurrent writers
// cannot tear it.
export const holdingStore = <A, E, R>(copy: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`UPDATE changes SET version = version WHERE 0`;
        const copied = yield* copy;
        yield* retireStore;
        return copied;
      }),
    ),
  );

const crossesVolumes = (error: PlatformError.PlatformError) =>
  (error.reason.cause as { readonly code?: unknown } | undefined)?.code ===
  "EXDEV";

export const moveDataDir = Effect.fnUntraced(function* <E, R>(
  move: {
    readonly from: string;
    // Git may report worktrees via symlink targets rather than from.
    readonly spellings: ReadonlyArray<string>;
    readonly to: string;
    // Real path of to, which git will report and worktree ids hash.
    readonly toReal: string;
    readonly pointerFile: string;
    readonly legacyPointerFile: string | null;
    readonly toDefault: boolean;
  },
  hooks: {
    readonly ready: Effect.Effect<void, E, R>;
    readonly holding: (
      worktreeIds: ReadonlyArray<string>,
    ) => Effect.Effect<void, E, R | Scope.Scope>;
    readonly releasing: Effect.Effect<void, E, R>;
    readonly copy: (
      from: string,
      to: string,
      landsAt: string,
    ) => Effect.Effect<void, E, R | SqlClient.SqlClient>;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* Git.Git;
  const registry = yield* Registry.Registry;
  const worktrees = yield* Worktrees.Worktrees;
  const { from, to, pointerFile, legacyPointerFile } = move;
  // Windows requires a writable handle ("r+") to fsync a file and cannot fsync
  // directories.
  const synced = (at: string, flag: "r" | "r+") =>
    Effect.scoped(
      Effect.flatMap(fs.open(at, { flag }), (handle) => handle.sync),
    );
  const flushedFile = (at: string) =>
    synced(at, byFamily({ posix: "r", windows: "r+" } as const));
  const flushedFolder = (at: string) =>
    byFamily({
      posix: synced(at, "r"),
      windows: Effect.void,
    });
  const underFrom = (at: string) =>
    move.spellings.find((dir) => isSameOrInside(at, dir));
  const projectsOutside = Effect.gen(function* () {
    const projects = yield* registry.listed;
    const inside = projects.find((project) => underFrom(project.path));
    if (inside !== undefined) {
      return yield* new ProjectInsideDataDir({ project: inside.name, from });
    }
    return projects;
  });
  const suffix = (yield* Random.nextInt).toString(36);
  const pointerTmp = `${pointerFile}.tmp.${suffix}`;
  const journal: Omit<Types.Mutable<Journal>, "moved"> & {
    moved: Array<Entry>;
  } = { from, to, partial: null, moved: [] };
  const journalFile = path.join(from, JOURNAL);
  const journalHere = Effect.suspend(() => writeJournal(journalFile, journal));
  let pointerStaged = false;
  let storeRetired = false;
  let journaled = false;
  let renamed = false;
  const moving = Effect.gen(function* () {
    // Settle any earlier move first rather than overwriting its journal.
    yield* resumeDataDirMove(from).pipe(Effect.ignoreCause({ log: "Warn" }));
    if (yield* fs.exists(journalFile).pipe(Effect.orElseSucceed(() => true))) {
      return yield* new EarlierMoveUnfinished();
    }
    yield* projectsOutside;
    yield* hooks.ready;
    // Stage before moving so an unwritable pointer fails early instead of
    // stranding the moved folder.
    if (!move.toDefault) {
      yield* fs.makeDirectory(path.dirname(pointerFile), { recursive: true });
      yield* fs.writeFileString(pointerTmp, `${to}\n`);
      yield* flushedFile(pointerTmp);
      pointerStaged = true;
    }
    yield* retireStore;
    storeRetired = true;
    // Re-check after retiring the store so no project registration raced in.
    const projects = yield* projectsOutside;
    yield* journalHere;
    journaled = true;

    // identityList may shelve idle worktrees, which writes to the store.
    const { rows, skipped } = yield* asMoveOwner(
      worktrees.identityList(projects, { primaryRef: false }),
    );
    // Missing project folders have nothing to carry, but an existing unlistable
    // project would strand its worktree ids.
    for (const { project, error } of skipped) {
      if (
        yield* fs.exists(project.path).pipe(Effect.orElseSucceed(() => true))
      ) {
        return yield* new ProjectUnlisted({
          project: project.name,
          cause: error,
        });
      }
    }
    const entries = rows.flatMap((i): Array<Entry & { oldId: string }> => {
      const under = underFrom(i.path);
      if (i.isPrimary || under === undefined) return [];
      return [
        {
          oldId: i.id,
          projectId: i.projectId,
          oldPath: i.path,
          newPath: path.join(
            move.toReal,
            i.path.slice(under.length).replace(/^[/\\]/, ""),
          ),
          capture: null,
          state: "planned",
        },
      ];
    });
    // Preflight that new ids are empty so undo can treat anything there as our
    // own re-key.
    for (const entry of entries) {
      const held = yield* keptUnderNewId(entry).pipe(
        Effect.orElseSucceed(() => true),
      );
      if (held) {
        const { oldPath, newPath } = entry;
        return yield* new KeptUnderNewId({ oldPath, newPath });
      }
    }
    yield* hooks.holding(entries.map(({ oldId }) => oldId));
    const repoOf = new Map(projects.map((one) => [one.id, one.path]));
    journal.moved = yield* Effect.forEach(entries, ({ oldId, ...entry }) =>
      git.readRef(repoOf.get(entry.projectId) ?? "", dirtyRef(oldId)).pipe(
        Effect.map((capture): Entry => ({
          ...entry,
          capture: Option.getOrNull(capture),
        })),
      ),
    );
    yield* journalHere;

    for (const entry of journal.moved) {
      yield* rekeyForward(entry);
      entry.state = "rekeyed";
      yield* journalHere;
    }

    yield* hooks.releasing;

    // Keep rename and setting renamed uninterruptible so cancellation cannot
    // undo after the folder moved.
    const landed = Effect.sync(() => {
      renamed = true;
    });
    // Windows refuses to rename a directory containing our open store file, so
    // always copy there.
    const rename = fs.rename(from, to).pipe(
      Effect.andThen(landed),
      Effect.as(true),
      Effect.catchIf(crossesVolumes, () => Effect.succeed(false)),
      Effect.uninterruptible,
    );
    const sameVolume = yield* byFamily({
      posix: rename,
      windows: Effect.succeed(false),
    });
    if (!sameVolume) {
      const partial = `${to}.partial-${suffix}`;
      journal.partial = partial;
      yield* journalHere;
      yield* hooks.copy(from, partial, to);
      yield* fs
        .rename(partial, to)
        .pipe(Effect.andThen(landed), Effect.uninterruptible);
    }
    yield* flushedFolder(path.dirname(to));
    if (sameVolume) yield* flushedFolder(path.dirname(from));

    // A concurrent startup rescue may have already committed the staged
    // pointer.
    yield* move.toDefault
      ? fs.remove(pointerFile, { force: true })
      : fs
          .rename(pointerTmp, pointerFile)
          .pipe(
            Effect.catch((error) =>
              Effect.flatMap(
                fs
                  .readFileString(pointerFile)
                  .pipe(Effect.orElseSucceed(() => "")),
                (now) => (now.trim() === to ? Effect.void : Effect.fail(error)),
              ),
            ),
          );
    if (legacyPointerFile !== null) {
      yield* fs.remove(legacyPointerFile, { force: true });
    }
    yield* flushedFolder(path.dirname(pointerFile));
    yield* finishMove(journal, to, { settle: false });
  }).pipe(
    Effect.onError(() =>
      Effect.gen(function* () {
        // A failed rename on a network volume may still have moved the folder.
        if (
          !renamed &&
          !(yield* fs.exists(from).pipe(Effect.orElseSucceed(() => true)))
        ) {
          renamed = true;
        }
        // Keep pointerTmp if the folder landed so the next startup can rescue
        // it.
        if (pointerStaged && !renamed) {
          yield* Effect.ignore(fs.remove(pointerTmp, { force: true }));
        }
        if (journaled && !renamed) {
          yield* undoMove(journal, from);
        } else if (storeRetired && !journaled) {
          yield* Effect.ignore(reviveStore);
        }
      }),
    ),
    Effect.scoped,
  );
  const lock = yield* DataDirLock;
  yield* lock.alone(moving, "30 seconds");
});

export const settleLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { dataDir } = yield* Paths.Paths;
    const owed =
      (yield* fs
        .exists(path.join(dataDir, JOURNAL))
        .pipe(Effect.orElseSucceed(() => true))) ||
      (yield* retired.pipe(Effect.orElseSucceed(() => true)));
    if (!owed) return;
    const lock = yield* DataDirLock;
    yield* lock.alone(resumeDataDirMove(dataDir), "2 seconds");
  }).pipe(
    Effect.ignoreCause({
      log: "Warn",
      message: "[data] the unfinished move failed",
    }),
  ),
);
