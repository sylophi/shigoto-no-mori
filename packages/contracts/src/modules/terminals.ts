import * as Schema from "effect/Schema";
import { defineContract, invoke, view, gatedBy } from "../contract.ts";
import {
  AttachTerminalPayloadSchema,
  CloseTerminalPayloadSchema,
  MoveTerminalPayloadSchema,
  OpenTerminalPayloadSchema,
  ResizeTerminalPayloadSchema,
  TerminalEventSchema,
  TerminalsSchema,
  VoidSchema,
  WriteTerminalPayloadSchema,
} from "../schemas/index.ts";

// Gated under the scripts' consent: a terminal runs anything, as a custom
// script already does.
const gated = gatedBy("runCommands");

export const terminalsContract = defineContract(
  "terminals",
  { scope: "host", version: 2 },
  view("list", VoidSchema, TerminalsSchema, gated),
  invoke(
    "open",
    OpenTerminalPayloadSchema,
    Schema.Struct({ terminalId: Schema.String }),
    gated,
  ),
  invoke("close", CloseTerminalPayloadSchema, VoidSchema, gated),
  // Its shell is sent there with a cd unless a command holds it.
  invoke("move", MoveTerminalPayloadSchema, VoidSchema, gated),
  view("attach", AttachTerminalPayloadSchema, TerminalEventSchema, gated),
  invoke("write", WriteTerminalPayloadSchema, VoidSchema, gated),
  invoke("resize", ResizeTerminalPayloadSchema, VoidSchema, gated),
);
