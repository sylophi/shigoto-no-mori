import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A worktree id is a hash of its path, so its rows have no foreign key: a
// mark outlives the checkout until it is cleared.
export const tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The listing falls back to registration order.
  yield* sql`CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    position INTEGER NOT NULL UNIQUE
  ) STRICT`;
  // By path, since a project demoted to terrier keeps its place.
  yield* sql`CREATE TABLE project_order (
    path TEXT PRIMARY KEY,
    position INTEGER NOT NULL UNIQUE
  ) STRICT`;
  yield* sql`CREATE TABLE worktree_marks (
    worktree_id TEXT NOT NULL,
    mark TEXT NOT NULL CHECK (mark IN ('shelved', 'autoPull', 'agentWorking')),
    PRIMARY KEY (worktree_id, mark)
  ) STRICT`;
  yield* sql`CREATE TABLE shelf_snapshots (
    worktree_id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    head TEXT,
    changed INTEGER NOT NULL
  ) STRICT`;
  yield* sql`CREATE TABLE device (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    device_id TEXT NOT NULL
  ) STRICT`;
  // Kept even when this build can't read it.
  yield* sql`CREATE TABLE shared_settings (
    key TEXT PRIMARY KEY,
    entry TEXT NOT NULL
  ) STRICT`;
  // A key this build doesn't model keeps its row.
  yield* sql`CREATE TABLE device_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT`;
  yield* sql`CREATE TABLE project_config (
    project_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (project_id, key)
  ) STRICT`;
  yield* sql`CREATE TABLE worktree_data (
    project_id TEXT NOT NULL,
    worktree_id TEXT NOT NULL,
    title TEXT,
    description TEXT,
    described_at INTEGER,
    ports TEXT,
    PRIMARY KEY (project_id, worktree_id)
  ) STRICT`;
  // project: scope is the project id, name empty. launcher: scope empty,
  // name the launcher id. script: scope the project id, name the script.
  yield* sql`CREATE TABLE usage (
    log TEXT NOT NULL CHECK (log IN ('project', 'launcher', 'script')),
    scope TEXT NOT NULL,
    name TEXT NOT NULL,
    at INTEGER NOT NULL
  ) STRICT`;
  yield* sql`CREATE INDEX usage_by_name ON usage (log, scope, name)`;
  yield* sql`CREATE TABLE script_sort (
    project_id TEXT PRIMARY KEY,
    mode TEXT NOT NULL
  ) STRICT`;
  yield* sql`CREATE TABLE script_lists (
    project_id TEXT NOT NULL,
    list TEXT NOT NULL CHECK (list IN ('order', 'launchRow')),
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (project_id, list, position)
  ) STRICT`;
  // An entry with no source path remembers that the project has none.
  yield* sql`CREATE TABLE icon_cache (
    project_path TEXT PRIMARY KEY,
    source_path TEXT,
    updated_at INTEGER NOT NULL
  ) STRICT`;
  // A file hashed against its blob holds those bytes while its stat stays
  // the same. Losing a record only costs reading the file again.
  yield* sql`CREATE TABLE clone_verified (
    source_id TEXT NOT NULL,
    path TEXT NOT NULL,
    record TEXT NOT NULL,
    PRIMARY KEY (source_id, path)
  ) STRICT`;
});
