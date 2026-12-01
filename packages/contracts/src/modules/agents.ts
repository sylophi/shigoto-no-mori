import { defineContract, invoke, gatedBy } from "../contract.ts";
import {
  AgentHarnessStatusListSchema,
  SetAgentHooksPayloadSchema,
  VoidSchema,
} from "../schemas/index.ts";

// Gated: the statuses name the host's home, and installing edits files in it.
export const agentsContract = defineContract(
  "agents",
  { scope: "host", version: 1 },
  invoke(
    "status",
    VoidSchema,
    AgentHarnessStatusListSchema,
    gatedBy("changeApp"),
  ),
  invoke(
    "setHooks",
    SetAgentHooksPayloadSchema,
    AgentHarnessStatusListSchema,
    gatedBy("changeApp"),
  ),
);
