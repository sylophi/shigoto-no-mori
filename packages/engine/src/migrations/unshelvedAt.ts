import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { watchTable } from "./changes.ts";
import { registryHint } from "./importJson.ts";

// The idle shelf counts it as a touch, so an unshelved worktree isn't
// shelved again by the next listing.
export const unshelvedAt = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE unshelved_at (
    worktree_id TEXT PRIMARY KEY,
    at INTEGER NOT NULL
  ) STRICT`;
  const rows = Object.entries(yield* registryHint("unshelvedAt", {})).map(
    ([worktree_id, at]) => ({ worktree_id, at }),
  );
  if (Arr.isArrayNonEmpty(rows)) {
    yield* sql`INSERT INTO unshelved_at ${sql.insert(rows)}`;
  }
  yield* watchTable("unshelved_at");
});
