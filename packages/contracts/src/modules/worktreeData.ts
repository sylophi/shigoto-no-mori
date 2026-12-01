import * as Schema from "effect/Schema";
import {
  defineContract,
  invoke,
  gatedBy,
  trackedCodeChange,
  ungated,
} from "../contract.ts";
import {
  ReadWorktreeDataPayloadSchema,
  ShigomoriWorktreeDataSchema,
  VoidSchema,
  PatchWorktreePortsPayloadSchema,
  WriteWorktreeDescriptionPayloadSchema,
} from "../schemas/index.ts";

export const worktreeDataContract = defineContract(
  "worktreeData",
  { scope: "host", version: 1 },
  invoke(
    "read",
    ReadWorktreeDataPayloadSchema,
    Schema.NullOr(ShigomoriWorktreeDataSchema),
    ungated,
  ),
  invoke(
    "patchPorts",
    PatchWorktreePortsPayloadSchema,
    VoidSchema,
    trackedCodeChange,
  ),
  // Carried onto its copy by the device that sent it or runs its mirror.
  invoke(
    "describe",
    WriteWorktreeDescriptionPayloadSchema,
    VoidSchema,
    gatedBy("changeCode"),
  ),
);
