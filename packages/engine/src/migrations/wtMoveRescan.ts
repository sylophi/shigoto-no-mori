import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// An earlier scan recorded a v2 root two projects of one folder name share
// under the first. This one records each under its own.
export const wtMoveRescan = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO wt_move_scan (id) VALUES (1) ON CONFLICT DO NOTHING`;
});
