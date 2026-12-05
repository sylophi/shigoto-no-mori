import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const mirrorAgreements = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE mirror_agreements (
    session TEXT PRIMARY KEY,
    state TEXT NOT NULL
  ) STRICT`;
});
