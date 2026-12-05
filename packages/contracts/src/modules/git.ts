import * as Schema from "effect/Schema";
import { push, defineContract, invoke, gatedBy, ungated } from "../contract.ts";
import { ProjectScopedPayloadSchema, VoidSchema } from "../schemas/index.ts";

export const gitContract = defineContract(
  "git",
  { scope: "host", version: 2 },
  // Gated: it always ends in an auto-pull pass, which fast-forwards the
  // marked worktrees.
  invoke(
    "refreshProject",
    ProjectScopedPayloadSchema,
    VoidSchema,
    gatedBy("changeCode"),
  ),
  // A quit waits on it as it does on any git work someone started.
  invoke("fetchProject", ProjectScopedPayloadSchema, VoidSchema, {
    ...gatedBy("changeCode"),
    busy: "fetch",
  }),
  // Read-class: a request only decides when the host's own pass runs, never
  // more often than its interval.
  invoke(
    "sweep",
    Schema.Struct({ renewal: Schema.Boolean }),
    Schema.Struct({ leaseMs: Schema.Finite }),
    ungated,
  ),
  push("refsRefreshed", ProjectScopedPayloadSchema, {
    remote: true,
  }),
  push(
    "fetchActive",
    Schema.Struct({
      ...ProjectScopedPayloadSchema.fields,
      active: Schema.Boolean,
    }),
    { remote: true },
  ),
  // A project's repository moved: a ref, HEAD, the index.
  push("projectChanged", ProjectScopedPayloadSchema, {
    remote: true,
  }),
);
