import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import { agentSessions } from "./migrations/agentSessions.ts";
import { changes } from "./migrations/changes.ts";
import { dropMirrorInvites } from "./migrations/dropMirrorInvites.ts";
import { freshInstall } from "./migrations/freshInstall.ts";
import { mirrorAgreements } from "./migrations/mirrorAgreements.ts";
import { mirrorHistory } from "./migrations/mirrorHistory.ts";
import { moving } from "./migrations/moving.ts";
import { retire2x } from "./migrations/retire2x.ts";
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
import * as Paths from "./Paths.ts";
import { StoreError, storeErrorOf } from "./storeErrors.ts";
import { retired, retireStore, reviveStore } from "./dataDirMoveJournal.ts";

export class StoreOpenError extends Schema.TaggedError<StoreOpenError>()(
  "StoreOpenError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  get store(): StoreError | undefined {
    return storeErrorOf(this.cause) ?? deniedFolder(this.cause);
  }

  override get message(): string {
    const { store } = this;
    return store === undefined || store.category === "failed"
      ? `Could not open the store at ${this.path}.`
      : `Could not open the store at ${this.path}. ${store.message}`;
  }
}

export const isStoreOpenError = Schema.is(StoreOpenError);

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

// Never edit what a released migration does to a store, because the store
// only records applied migration ids. Up to 3.22, migrations 2, 3, 5, 9 and 10
// also read a 2.x data dir's files, which changed nothing in a data dir
// without them.
const history = {
  "1_tables": tables,
  "2_import_json": freshInstall,
  "3_agent_sessions": agentSessions,
  "4_changes": changes,
  "5_unshelved_at": unshelvedAt,
  "6_terminals": terminals,
  "7_wt_folder": wtFolder,
  "8_running_scripts": runningScripts,
  "9_mirror_agreements": mirrorAgreements,
  "10_mirror_history": mirrorHistory,
  "12_v2_import": v2Import,
  "13_moving": moving,
  "14_wt_moves_watched": wtMovesWatched,
  "15_worktree_terminals": worktreeTerminals,
  "16_drop_mirror_invites": dropMirrorInvites,
  "17_running_script_groups": runningScriptGroups,
  "18_wt_move_rescan": wtMoveRescan,
  "19_retire_2x": retire2x,
};
const newest = Math.max(
  ...Object.keys(history).map((key) => Number.parseInt(key, 10)),
);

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

const latestApplied = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [table] = yield* sql`SELECT name FROM sqlite_master
    WHERE type = 'table' AND name = 'effect_sql_migrations'`;
  if (table === undefined) return 0;
  const [row] = yield* sql<{ latest: number | null }>`
    SELECT MAX(migration_id) AS latest FROM effect_sql_migrations`;
  return row?.latest ?? 0;
});

// What a 2.x release kept the projects and the device's identity in. Only
// 3.22 and earlier import them, so a store started beside them would strand
// them.
const V2_FILES = ["registry.json", "config.json", "state.json"];

export const layer = (
  open: OpenDatabase,
): Layer.Layer<
  SqlClient.SqlClient,
  StoreOpenError,
  Paths.Paths | FileSystem.FileSystem | Path.Path
> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const { dataDir, store } = yield* Paths.Paths;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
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
        // WAL mode is crash-safe at NORMAL without fsyncing every commit.
        yield* Effect.ignore(client`PRAGMA synchronous = NORMAL`);
        const latest = yield* latestApplied.pipe(
          Effect.provideService(SqlClient.SqlClient, client),
        );
        if (latest > newest) {
          return yield* new StoreError({ category: "newer", cause: latest });
        }
        if (latest === 0) {
          const v2 = yield* Effect.forEach(V2_FILES, (file) =>
            fs.exists(path.join(dataDir, file)),
          );
          if (v2.some(Boolean)) {
            return yield* new StoreError({
              category: "unmigrated",
              cause: undefined,
            });
          }
        }
        // Skip running the migrator when up to date because it takes a write
        // lock that blocks read-only callers.
        if (latest < newest) {
          yield* takingWrites(
            migrate({ loader: Migrator.fromRecord(history) }),
          ).pipe(Effect.provideService(SqlClient.SqlClient, client));
        }
        return client;
      }).pipe(
        Effect.mapError((cause) => new StoreOpenError({ path: store, cause })),
      );
      return Context.make(SqlClient.SqlClient, sql);
    }),
  ).pipe(Layer.provide(Reactivity.layer));
