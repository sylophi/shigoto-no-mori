import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { watchTable } from "./changes.ts";

// The idle shelf counts it as a touch, so an unshelved worktree isn't
// shelved again by the next listing.
export const unshelvedAt = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE unshelved_at (
    worktree_id TEXT PRIMARY KEY,
    at INTEGER NOT NULL
  ) STRICT`;
  yield* watchTable("unshelved_at");
});
