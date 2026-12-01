import { CORE_VERSION } from "../protocol.ts";
import * as Schema from "effect/Schema";
import { push, defineContract, invoke, view } from "../contract.ts";
import { VoidSchema } from "../schemas/index.ts";

// Off, the device link refuses every call a peer makes, reads included, and
// pushes peers nothing.
export const sharingContract = defineContract(
  "sharing",
  { scope: "host", version: CORE_VERSION },
  // This device's own: no peer reads or flips it.
  invoke("read", VoidSchema, Schema.Boolean, { remote: false, gated: false }),
  view("watch", VoidSchema, Schema.Boolean, { remote: false, gated: false }),
  invoke("set", Schema.Boolean, VoidSchema, { remote: false, gated: true }),
  // A peer hears it whether or not this device shares.
  push("changed", Schema.Boolean, { remote: true }),
);
