import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The doctor deletes only a leftover whose hash is the one verified, never
// one a v2 build wrote since.
export const v2Import = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE v2_import (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    files TEXT NOT NULL
  ) STRICT`;
});
