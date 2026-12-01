import * as Schema from "effect/Schema";
import { defineContract, invoke, gatedBy, ungated } from "../contract.ts";
import {
  ProjectScopedPayloadSchema,
  StoredShigomoriConfigSchema,
  VoidSchema,
  PatchShigomoriPayloadSchema,
  SyncProjectSettingsPayloadSchema,
} from "../schemas/index.ts";

export const shigomoriContract = defineContract(
  "shigomori",
  { scope: "host", version: 1 },
  invoke(
    "read",
    ProjectScopedPayloadSchema,
    Schema.NullOr(StoredShigomoriConfigSchema),
    ungated,
  ),
  invoke("patch", PatchShigomoriPayloadSchema, VoidSchema, {
    ...gatedBy("runCommands"),
    tracksProjectUsage: true,
  }),
  // Turned on, the other devices take this project's settings.
  invoke(
    "syncSettings",
    SyncProjectSettingsPayloadSchema,
    VoidSchema,
    gatedBy("runCommands"),
  ),
);
