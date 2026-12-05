import * as Schema from "effect/Schema";
import { defineContract, invoke, view, ungated } from "../contract.ts";
import {
  DetectedLauncherSchema,
  LaunchedSchema,
  LauncherEntrySchema,
  LaunchPayloadSchema,
  OpenFilePayloadSchema,
  ProjectScopedPayloadSchema,
  VoidSchema,
} from "../schemas/index.ts";

const LaunchersForProjectSchema = Schema.Struct({
  entries: Schema.Array(LauncherEntrySchema),
  // Lets the row tell "nothing installed" from "you hid it all".
  hiddenCount: Schema.Natural,
});

// Tagged host: a GUI app it starts opens on the machine with the files.
export const launchersContract = defineContract(
  "launchers",
  { scope: "host", version: 2 },
  invoke("detect", VoidSchema, Schema.Array(DetectedLauncherSchema), ungated),
  view(
    "watchForProject",
    ProjectScopedPayloadSchema,
    LaunchersForProjectSchema,
    ungated,
  ),
  // remote false: it spawns an arbitrary shell command from config, the one
  // clear remote code execution vector.
  invoke("launch", LaunchPayloadSchema, LaunchedSchema, {
    tracksProjectUsage: true,
    remote: false,
  }),
  // A worktree's file in this machine's editor, like launch: what
  // opens is this machine's.
  invoke("openFile", OpenFilePayloadSchema, LaunchedSchema, {
    remote: false,
  }),
);
