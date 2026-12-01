import { defineContract, invoke, view, ungated } from "../contract.ts";
import {
  WorktreeScopedPayloadSchema,
  WorktreePortsResultSchema,
} from "../schemas/index.ts";

// The caller never names a port, which keeps this from being a loopback
// scanner a read-only peer could drive.
export const portsContract = defineContract(
  "ports",
  { scope: "host", version: 1 },
  invoke(
    "list",
    WorktreeScopedPayloadSchema,
    WorktreePortsResultSchema,
    ungated,
  ),
  view(
    "watch",
    WorktreeScopedPayloadSchema,
    WorktreePortsResultSchema,
    ungated,
  ),
);
