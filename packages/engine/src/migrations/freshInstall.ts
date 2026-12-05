import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The settings a new data dir starts with.
export const freshInstall = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO device_config (key, value)
    VALUES ('doubutsuNames', 'true')`;
});
