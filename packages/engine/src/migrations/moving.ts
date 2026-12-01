import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A row the next start finds is a move a crash cut short. `link` (the
// checkout's `.git` file, which git's move keeps) tells the moved checkout
// from another made at the destination since. `carried` is set in the
// transaction that re-keys, which a resume never repeats.
export const moving = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE moving (
    from_path TEXT PRIMARY KEY,
    to_path TEXT NOT NULL,
    project_id TEXT NOT NULL,
    link TEXT NOT NULL,
    carried INTEGER NOT NULL DEFAULT 0,
    partial TEXT,
    pid INTEGER NOT NULL,
    started_at INTEGER NOT NULL
  ) STRICT`;
});
