import * as Schema from "effect/Schema";
import {
  push,
  defineContract,
  invoke,
  view,
  gatedBy,
  ungated,
} from "../contract.ts";
import {
  CancelScriptPayloadSchema,
  FollowScriptPayloadSchema,
  OrphanScriptReportSchema,
  RemovedWorktreeScriptsSchema,
  ResizeScriptPayloadSchema,
  RunScriptPayloadSchema,
  RunningScriptsSchema,
  ScriptFeedEventSchema,
  VoidSchema,
  WriteScriptPayloadSchema,
} from "../schemas/index.ts";

export const scriptsContract = defineContract(
  "scripts",
  { scope: "host", version: 2 },
  invoke(
    "run",
    RunScriptPayloadSchema,
    Schema.Struct({ runId: Schema.String }),
    { ...gatedBy("runCommands"), tracksProjectUsage: true },
  ),
  invoke(
    "cancel",
    CancelScriptPayloadSchema,
    Schema.Struct({ cancelled: Schema.Boolean }),
    gatedBy("runCommands"),
  ),
  // No-ops for a run with no PTY here.
  invoke("write", WriteScriptPayloadSchema, VoidSchema, gatedBy("runCommands")),
  invoke(
    "resize",
    ResizeScriptPayloadSchema,
    VoidSchema,
    gatedBy("runCommands"),
  ),
  // Gated: a run's command line is as private as the run.
  view("watch", VoidSchema, RunningScriptsSchema, gatedBy("runCommands")),
  // Payload-free: the list read is cheap.
  push("changed", VoidSchema, { remote: true }),
  // Gated: a run's output is as private as its terminal.
  view(
    "follow",
    FollowScriptPayloadSchema,
    ScriptFeedEventSchema,
    gatedBy("runCommands"),
  ),
  // Forgets a run that ended.
  invoke(
    "clear",
    CancelScriptPayloadSchema,
    VoidSchema,
    gatedBy("runCommands"),
  ),
  // The run's console went with the worktree row, so this is the only
  // place the stop can be reported.
  push("stoppedForRemovedWorktree", RemovedWorktreeScriptsSchema, {
    remote: true,
  }),
  invoke("orphanReport", VoidSchema, OrphanScriptReportSchema, ungated),
);
