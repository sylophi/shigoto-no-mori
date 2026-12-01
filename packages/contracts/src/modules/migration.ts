import * as Schema from "effect/Schema";
import { push, defineContract, invoke } from "../contract.ts";
import { MigrationSchema, VoidSchema } from "../schemas/index.ts";

// The shell serves it, since the move into wt/ runs before the host's
// services start. Null until the host has said, and once a window has gone
// on to the app.
export const migrationContract = defineContract(
  "migration",
  "client",
  invoke("read", VoidSchema, Schema.NullOr(MigrationSchema)),
  invoke("continue", VoidSchema, VoidSchema),
  // The stuck moves tried again, once what held them is closed.
  invoke("retry", VoidSchema, VoidSchema),
  push("changed", Schema.NullOr(MigrationSchema)),
);
