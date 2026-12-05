import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What only the move of a 2.x data dir's worktrees/ folders into wt/ and the
// import of its files kept: the moves still owed with what stopped them,
// and the two tables that said what was left to look at.
export const retire2x = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM wt_moves WHERE moved = 0`;
  yield* sql`ALTER TABLE wt_moves DROP COLUMN moved`;
  yield* sql`ALTER TABLE wt_moves DROP COLUMN error`;
  yield* sql`DROP TABLE wt_move_scan`;
  yield* sql`DROP TABLE v2_import`;
});
