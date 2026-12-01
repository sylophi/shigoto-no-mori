import * as Schema from "effect/Schema";
import { defineContract, invoke } from "../contract.ts";
import { ReleaseSchema, VoidSchema } from "../schemas/index.ts";

// A CLIENT module: the release list is the same for every device.
export const releasesContract = defineContract(
  "releases",
  "client",
  invoke("list", VoidSchema, Schema.Array(ReleaseSchema)),
);
