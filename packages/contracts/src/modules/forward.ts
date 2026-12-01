import * as Schema from "effect/Schema";
import { defineContract, invoke, gatedBy } from "../contract.ts";
import { HexId32Schema } from "../schemas/hexId.ts";
import { PortNumberSchema, VoidSchema } from "../schemas/index.ts";
import { strict } from "../schemas/strict.ts";

// Dials 127.0.0.1 only: the feature is the remote machine's own dev server,
// never a hop beyond it.

// Client-minted, so the host's first bytes always find the caller's end.
const ChannelIdSchema = HexId32Schema;

const ForwardOpenPayloadSchema = strict(
  Schema.Struct({
    port: PortNumberSchema,
    channelId: ChannelIdSchema,
  }),
);

export const forwardContract = defineContract(
  "forward",
  { scope: "host", version: 1 },
  invoke("open", ForwardOpenPayloadSchema, VoidSchema, gatedBy("reachServers")),
);
