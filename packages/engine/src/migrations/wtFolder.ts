import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The move runs at the engine's start, outside this transaction
// (WtFolder.ts). `moved` stays set once done, so the host can re-open a
// mirror whose root moved.
export const wtFolder = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE wt_moves (
    from_path TEXT PRIMARY KEY,
    to_path TEXT NOT NULL,
    project_id TEXT NOT NULL,
    moved INTEGER NOT NULL DEFAULT 0,
    error TEXT
  ) STRICT`;
  yield* sql`CREATE TABLE wt_move_scan (
    id INTEGER PRIMARY KEY CHECK (id = 1)
  ) STRICT`;
  yield* sql`INSERT INTO wt_move_scan (id) VALUES (1)`;
});
