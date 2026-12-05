import * as Schema from "effect/Schema";
import { defineContract, invoke, view, gatedBy, ungated } from "../contract.ts";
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
  // The one-off read is another device's, when it clones the project.
  invoke(
    "read",
    ProjectScopedPayloadSchema,
    Schema.NullOr(StoredShigomoriConfigSchema),
    ungated,
  ),
  view(
    "watch",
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
