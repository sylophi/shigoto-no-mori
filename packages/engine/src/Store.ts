import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import {
  importFiles,
  SKIPPED,
  StoreImportError,
} from "./migrations/importJson.ts";
import { agentSessions } from "./migrations/agentSessions.ts";
import { changes } from "./migrations/changes.ts";
import { dropMirrorInvites } from "./migrations/dropMirrorInvites.ts";
import { mirrorAgreements } from "./migrations/mirrorAgreements.ts";
import { mirrorHistory } from "./migrations/mirrorHistory.ts";
import { moving } from "./migrations/moving.ts";
import { runningScriptGroups } from "./migrations/runningScriptGroups.ts";
import { runningScripts } from "./migrations/runningScripts.ts";
import { tables } from "./migrations/tables.ts";
import { terminals } from "./migrations/terminals.ts";
import { unshelvedAt } from "./migrations/unshelvedAt.ts";
import { v2Import } from "./migrations/v2Import.ts";
import { wtFolder } from "./migrations/wtFolder.ts";
import { worktreeTerminals } from "./migrations/worktreeTerminals.ts";
import { wtMoveRescan } from "./migrations/wtMoveRescan.ts";
import { wtMovesWatched } from "./migrations/wtMovesWatched.ts";
import * as Migration from "./Migration.ts";
import * as Paths from "./Paths.ts";
import { StoreError, storeErrorOf, UNMIGRATED } from "./storeErrors.ts";
import { retired, retireStore, reviveStore } from "./dataDirMoveJournal.ts";
import {
  hashesOf,
  recordVerified,
  removeV2Files,
  sameHashes,
  v2Files,
} from "./v2Files.ts";

export class StoreOpenError extends Schema.TaggedError<StoreOpenError>()(
  "StoreOpenError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    const store = storeErrorOf(this.cause) ?? deniedFolder(this.cause);
    return store === undefined || store.category === "failed"
      ? `Could not open the store at ${this.path}.`
      : `Could not open the store at ${this.path}. ${store.message}`;
  }
}

const deniedFolder = (cause: unknown): StoreError | undefined =>
  Predicate.isTagged(cause, "PlatformError") &&
  Predicate.hasProperty(cause, "reason") &&
  Predicate.isTagged(cause.reason, "PermissionDenied")
    ? new StoreError({ category: "read-only", cause })
    : undefined;

// Runtime-specific opener because Bun's SQLite cannot load extensions required
// by the Node driver.
export type OpenDatabase = (
  filename: string,
  options?: {
    readonly disableWAL?: boolean;
    readonly busyTimeout?: Duration.Input;
  },
) => Effect.Effect<
  SqlClient.SqlClient,
  SqlError,
  Scope.Scope | Reactivity.Reactivity
>;

const migrate = Migrator.make({});

type Platform = Context.Context<
  Paths.Paths | FileSystem.FileSystem | Path.Path
>;

// Strip ambient SqlClient so file-reading migrations cannot accidentally write
// to an outer store.
const platformOnly = Effect.map(
  Effect.context<Paths.Paths | FileSystem.FileSystem | Path.Path>(),
  Context.pick(Paths.Paths, FileSystem.FileSystem, Path.Path),
);

// Never edit released migrations in place because the store only records
// applied migration ids.
const history = (platform: Platform, lenient: boolean) => ({
  "1_tables": tables,
  "2_import_json": Effect.provideContext(importFiles(lenient), platform),
  "3_agent_sessions": Effect.provideContext(agentSessions, platform),
  "4_changes": changes,
  "5_unshelved_at": Effect.provideContext(unshelvedAt, platform),
  "6_terminals": terminals,
  "7_wt_folder": wtFolder,
  "8_running_scripts": runningScripts,
  "9_mirror_agreements": Effect.provideContext(mirrorAgreements, platform),
  "10_mirror_history": Effect.provideContext(mirrorHistory, platform),
  "12_v2_import": v2Import,
  "13_moving": moving,
  "14_wt_moves_watched": wtMovesWatched,
  "15_worktree_terminals": worktreeTerminals,
  "16_drop_mirror_invites": dropMirrorInvites,
  "17_running_script_groups": runningScriptGroups,
  "18_wt_move_rescan": wtMoveRescan,
});

// A store a data-folder move left refusing writes still takes its migrations,
// which otherwise go unapplied while the store opens all the same. It refuses
// again after, the new tables with it.
const takingWrites = <A, E, R>(migrating: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    if (!(yield* retired)) return yield* migrating;
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      reviveStore.pipe(
        Effect.andThen(migrating),
        Effect.tap(() => retireStore),
      ),
    );
  });

const importVerified = (open: OpenDatabase, platform: Platform) =>
  Effect.gen(function* () {
    const store = yield* SqlClient.SqlClient;
    let skips = 0;
    const counting = Logger.make((options) => {
      if (JSON.stringify(options.message).includes(SKIPPED)) skips += 1;
    });
    const memory = yield* open(":memory:");
    yield* migrate({
      loader: Migrator.fromRecord(history(platform, false)),
    }).pipe(
      Effect.provideService(SqlClient.SqlClient, memory),
      Effect.provide(Logger.layer([counting], { mergeWithExisting: true })),
    );
    if (skips > 0) return false;
    const held = yield* store<{ name: string }>`SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      AND name <> 'effect_sql_migrations' ORDER BY name`;
    for (const { name } of held) {
      const rows = (client: SqlClient.SqlClient) =>
        Effect.map(client.unsafe(`SELECT * FROM "${name}"`), (found) =>
          found.map((row) => JSON.stringify(row)).toSorted(),
        );
      const [kept, said] = [yield* rows(store), yield* rows(memory)];
      if (
        kept.length !== said.length ||
        kept.some((row, i) => row !== said[i])
      ) {
        return false;
      }
    }
    return true;
  }).pipe(Effect.scoped);

const removeImported = (open: OpenDatabase, platform: Platform) =>
  Effect.gen(function* () {
    const files = yield* v2Files;
    // Re-hash after verifying to catch any v2 build writing to the files
    // mid-check.
    const before = yield* hashesOf(files);
    const verified = yield* importVerified(open, platform);
    const after = yield* hashesOf(yield* v2Files);
    // Missing hashes mean a file could not be read, so refuse to delete.
    const read = Object.keys(before).length === files.length;
    if (!verified || !read || !sameHashes(before, after)) {
      return yield* Effect.logWarning(
        "Left the v2 files in place: the import couldn't be verified",
      );
    }
    yield* recordVerified(before);
    yield* removeV2Files(files);
  }).pipe(
    Effect.provideContext(platform),
    Effect.catchCause((cause) =>
      Effect.logWarning("Left the v2 files in place", cause),
    ),
  );

const latestApplied = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [table] = yield* sql`SELECT name FROM sqlite_master
    WHERE type = 'table' AND name = 'effect_sql_migrations'`;
  if (table === undefined) return 0;
  const [row] = yield* sql<{ latest: number | null }>`
    SELECT MAX(migration_id) AS latest FROM effect_sql_migrations`;
  return row?.latest ?? 0;
});

const V2_FILES = ["registry.json", "config.json", "state.json"];

const owesImport = (dataDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    const files = yield* Effect.forEach(V2_FILES, (file) =>
      fs.exists(path.join(dataDir, file)),
    );
    if (!files.some(Boolean)) return false;
    const [table] = yield* sql`SELECT name FROM sqlite_master
      WHERE type = 'table' AND name = 'effect_sql_migrations'`;
    if (table === undefined) return true;
    const [imported] = yield* sql`SELECT migration_id
      FROM effect_sql_migrations WHERE migration_id = 2`;
    return imported === undefined;
  });

const openFailure = (path: string) => (cause: unknown) =>
  cause instanceof Migrator.MigrationError &&
  cause.cause instanceof StoreImportError
    ? cause.cause
    : new StoreOpenError({ path, cause });

export const layer = (
  open: OpenDatabase,
): Layer.Layer<
  SqlClient.SqlClient,
  StoreOpenError | StoreImportError,
  Paths.Paths | FileSystem.FileSystem | Path.Path | Migration.Migration
> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const { dataDir, store } = yield* Paths.Paths;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const migration = yield* Migration.Migration;
      const platform = yield* platformOnly;
      const importing = (state: "running" | "done") =>
        migration.update((current) =>
          current.import === null ? current : { ...current, import: { state } },
        );
      const stuck = (reason: string) =>
        Effect.gen(function* () {
          const v2 = yield* Effect.forEach(V2_FILES, (file) =>
            fs
              .exists(path.join(dataDir, file))
              .pipe(Effect.orElseSucceed(() => false)),
          );
          yield* migration.update((current) =>
            current.import === null && !v2.some(Boolean)
              ? current
              : {
                  planned: true,
                  import: { state: "stuck", reason },
                  worktrees: current.worktrees ?? Migration.WAITING_MOVE,
                },
          );
        });
      const sql = yield* Effect.gen(function* () {
        // Restrict dataDir and store to the owner because they hold worktrees,
        // script output, and terminal history.
        yield* fs.makeDirectory(dataDir, { recursive: true });
        yield* Effect.ignore(fs.chmod(dataDir, 0o700));
        // Pre-create with 0o600 because SQLite inherits the database file's
        // mode for its journal files.
        yield* fs.writeFile(store, new Uint8Array(), {
          flag: "a",
          mode: 0o600,
        });
        const client = yield* open(store);
        const owed = yield* owesImport(dataDir).pipe(
          Effect.provideService(SqlClient.SqlClient, client),
        );
        if (owed) {
          yield* migration.update(() => ({
            planned: true,
            import: { state: "running" },
            worktrees: Migration.WAITING_MOVE,
          }));
        }
        // Skip running the migrator when up to date because it takes a write
        // lock that blocks read-only callers.
        const migrations = history(platform, false);
        const newest = Math.max(
          ...Object.keys(migrations).map((key) => Number.parseInt(key, 10)),
        );
        const latest = yield* latestApplied.pipe(
          Effect.provideService(SqlClient.SqlClient, client),
        );
        if (latest > newest) {
          return yield* new StoreError({ category: "newer", cause: latest });
        }
        const due = owed || latest < newest;
        const ran = due
          ? yield* takingWrites(
              migrate({ loader: Migrator.fromRecord(migrations) }),
            ).pipe(Effect.provideService(SqlClient.SqlClient, client))
          : [];
        // Only clean up v2 files if this process ran migration 2, not a
        // concurrent one.
        if (ran.some(([id]) => id === 2)) {
          yield* removeImported(open, platform).pipe(
            Effect.provideService(SqlClient.SqlClient, client),
          );
        }
        yield* importing("done");
        return client;
      }).pipe(
        Effect.mapError(openFailure(store)),
        Effect.tapError((error) => stuck(error.message)),
      );
      return Context.make(SqlClient.SqlClient, sql);
    }),
  ).pipe(Layer.provide(Reactivity.layer));

// Read-only in-memory import of v2 files. Triggers abort any write with
// UNMIGRATED.
export const fromFiles = (
  open: OpenDatabase,
  lenient: boolean,
): Layer.Layer<
  SqlClient.SqlClient,
  StoreOpenError | StoreImportError,
  Paths.Paths | FileSystem.FileSystem | Path.Path
> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const platform = yield* platformOnly;
      const client = yield* open(":memory:");
      yield* migrate({
        loader: Migrator.fromRecord(history(platform, lenient)),
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, client),
        Effect.mapError(openFailure(":memory:")),
      );
      const made = yield* client<{ name: string }>`SELECT name
        FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`;
      for (const { name } of made) {
        for (const change of ["INSERT", "UPDATE", "DELETE"]) {
          yield* client.unsafe(
            `CREATE TRIGGER "${name}_${change.toLowerCase()}_unmigrated"
              BEFORE ${change} ON "${name}"
              BEGIN SELECT RAISE(ABORT, '${UNMIGRATED}'); END`,
          );
        }
      }
      return Context.make(SqlClient.SqlClient, client);
    }).pipe(
      Effect.catchTags({
        SqlError: (cause) =>
          Effect.fail(new StoreOpenError({ path: ":memory:", cause })),
      }),
    ),
  ).pipe(Layer.provide(Reactivity.layer));

export const importOwed = (
  open: OpenDatabase,
): Effect.Effect<
  boolean,
  StoreOpenError,
  Paths.Paths | FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const { dataDir, store } = yield* Paths.Paths;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const exists = (file: string) =>
      fs
        .exists(file)
        .pipe(
          Effect.mapError((cause) => new StoreOpenError({ path: file, cause })),
        );
    const v2 = yield* Effect.forEach(V2_FILES, (file) =>
      exists(path.join(dataDir, file)),
    );
    if (!v2.some(Boolean)) return false;
    if (!(yield* exists(store))) return true;
    return yield* Effect.flatMap(open(store), (client) =>
      owesImport(dataDir).pipe(
        Effect.provideService(SqlClient.SqlClient, client),
      ),
    ).pipe(
      Effect.scoped,
      Effect.provide(Reactivity.layer),
      Effect.mapError((cause) => new StoreOpenError({ path: store, cause })),
    );
  });
