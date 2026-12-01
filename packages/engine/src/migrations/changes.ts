import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// No views show the rest, and a clone checkout writes a row per file into
// clone_verified.
const firstTables = [
  "projects",
  "project_order",
  "worktree_marks",
  "shelf_snapshots",
  "device",
  "shared_settings",
  "device_config",
  "project_config",
  "worktree_data",
  "usage",
  "script_sort",
  "script_lists",
  "agent_sessions",
] as const;

export const watchedTables = [
  ...firstTables,
  "unshelved_at",
  "wt_moves",
] as const;

// Triggers bump a table's version on every row any connection writes, so a
// reader learns which tables changed from one small table.
export const changes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE changes (
    name TEXT PRIMARY KEY,
    version INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID`;
  for (const table of firstTables) yield* watchTable(table);
});

export const watchTable = (table: (typeof watchedTables)[number]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO changes (name) VALUES (${table})`;
    for (const operation of ["INSERT", "UPDATE", "DELETE"]) {
      // Names can't be bound, and these are this module's own.
      yield* sql.unsafe(
        `CREATE TRIGGER changes_${table}_${operation.toLowerCase()} AFTER ${operation} ON ${table} BEGIN UPDATE changes SET version = version + 1 WHERE name = '${table}'; END`,
      );
    }
  });
