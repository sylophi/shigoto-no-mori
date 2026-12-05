import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Asked for the scan of a 2.x data dir's worktrees/ folders once more.
export const wtMoveRescan = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO wt_move_scan (id) VALUES (1) ON CONFLICT DO NOTHING`;
});
