import * as Schema from "effect/Schema";
import { defineContract, invoke, gatedBy } from "../contract.ts";
import {
  DirectoryListingSchema,
  PathPayloadSchema,
  VoidSchema,
  VolumeSchema,
} from "../schemas/index.ts";

// Gated though they are reads: these handlers disclose arbitrary absolute
// paths, so a host that accepts no commands refuses them as a mutation.
export const fsContract = defineContract(
  "fs",
  { scope: "host", version: 1 },
  invoke(
    "listDirectory",
    PathPayloadSchema,
    DirectoryListingSchema,
    gatedBy("browseFiles"),
  ),
  invoke(
    "listVolumes",
    VoidSchema,
    Schema.Array(VolumeSchema),
    gatedBy("browseFiles"),
  ),
  invoke(
    "scanForGitRepos",
    PathPayloadSchema,
    Schema.Array(Schema.String),
    gatedBy("browseFiles"),
  ),
  invoke(
    "isGitRepo",
    PathPayloadSchema,
    Schema.Boolean,
    gatedBy("browseFiles"),
  ),
);
