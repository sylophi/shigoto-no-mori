import { defineContract, invoke, view, gatedBy, ungated } from "../contract.ts";
import {
  StoredGlobalConfigSchema,
  VoidSchema,
  WriteDeviceSettingsPayloadSchema,
} from "../schemas/index.ts";

export const globalConfigContract = defineContract(
  "globalConfig",
  { scope: "host", version: 2 },
  // Loose so keys it doesn't model (a 2.x document's client keys, a newer
  // build's) pass through. It carries no secret, so it is served ungated.
  invoke("read", VoidSchema, StoredGlobalConfigSchema, ungated),
  view("watch", VoidSchema, StoredGlobalConfigSchema, ungated),
  // Over the device link it only runs for a peer while this host accepts
  // commands. The strict patch schema rejects unknown keys, so nothing the
  // Settings form doesn't manage is reachable from here.
  invoke(
    "writeDeviceSettings",
    WriteDeviceSettingsPayloadSchema,
    VoidSchema,
    gatedBy("changeApp"),
  ),
);
