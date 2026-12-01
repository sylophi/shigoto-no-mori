import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const terminals = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE saved_terminals (
    terminal_id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    cwd TEXT NOT NULL,
    opened_at INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    history TEXT NOT NULL
  ) STRICT`;
  yield* sql`CREATE TABLE terminal_folder (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    path TEXT NOT NULL
  ) STRICT`;
});
