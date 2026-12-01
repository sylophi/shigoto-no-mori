import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A lifecycle script runs in the host's group, so the sweep must not signal
// it as one. Every row before this step was a PTY run's.
export const runningScriptGroups = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE running_scripts
    ADD COLUMN group_leader INTEGER NOT NULL DEFAULT 1
    CHECK (group_leader IN (0, 1))`;
});
