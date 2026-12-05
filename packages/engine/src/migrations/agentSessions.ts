import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A worktree lists its sessions in the order they were bound (rowid).
export const agentSessions = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE agent_sessions (
    harness TEXT NOT NULL,
    session TEXT NOT NULL,
    worktree_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('working', 'waiting', 'idle')),
    at INTEGER NOT NULL,
    waits TEXT NOT NULL,
    title TEXT,
    tool TEXT,
    need TEXT,
    message TEXT,
    PRIMARY KEY (harness, session)
  ) STRICT`;
});
