import { push, defineContract, invoke, gatedBy, ungated } from "../contract.ts";
import {
  MoveDataDirPayloadSchema,
  NukeProgressSchema,
  NukeReportSchema,
  RuntimeInfoSchema,
  VoidSchema,
} from "../schemas/index.ts";

// nuke stays on the loopback: wiping a machine is for whoever sits at it.
// The host relaunches itself after a moveDataDir from no window, which has
// no window module to acknowledge with.
export const runtimeContract = defineContract(
  "runtime",
  { scope: "host", version: 1 },
  invoke("info", VoidSchema, RuntimeInfoSchema, ungated),
  // The files go at the next start (window:nuke).
  invoke("nuke", VoidSchema, NukeReportSchema, { remote: false }),
  invoke(
    "moveDataDir",
    MoveDataDirPayloadSchema,
    VoidSchema,
    gatedBy("changeApp"),
  ),
  push("nukeProgress", NukeProgressSchema, {
    remote: true,
  }),
);
