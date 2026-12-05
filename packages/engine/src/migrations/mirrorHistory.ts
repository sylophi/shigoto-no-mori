import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A thread's events are kept newest first.
export const mirrorHistory = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE mirror_history (
    worktree_id TEXT PRIMARY KEY,
    events TEXT NOT NULL
  ) STRICT`;
});
