import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The sweep signals -pid, so pid 1 would be every process the app may
// signal, and an owner of 1 (launchd) always reads as alive.
export const runningScripts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE running_scripts (
    run_id TEXT PRIMARY KEY,
    owner_pid INTEGER NOT NULL CHECK (owner_pid >= 2),
    pid INTEGER NOT NULL CHECK (pid >= 2),
    project_id TEXT NOT NULL,
    worktree_id TEXT NOT NULL,
    started_at INTEGER NOT NULL CHECK (started_at > 0),
    command TEXT NOT NULL
  ) STRICT`;
});
