import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// `wt_moves` says where a worktree's folder went. The rest tracked the move of
// a 2.x data dir's worktrees/ folders into wt/, until `retire2x`.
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
