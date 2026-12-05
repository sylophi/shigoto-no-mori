import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Held the hashes of the 2.x files an import verified, until `retire2x`.
export const v2Import = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE v2_import (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    files TEXT NOT NULL
  ) STRICT`;
});
