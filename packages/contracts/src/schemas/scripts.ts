import * as Schema from "effect/Schema";
import {
  ProjectScopedPayloadSchema,
  WorktreeScopedPayloadSchema,
} from "./payloads.ts";

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

const ScriptNameSchema = Schema.Literals([
  "setup",
  "teardown",
  "port-pool-provision",
  "port-pool-release",
]);
export type ScriptName = typeof ScriptNameSchema.Type;

export const RunScriptPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  script: ScriptNameSchema,
});

const PackageManagerSchema = Schema.NullOr(
  Schema.Literals(["bun", "pnpm", "yarn", "npm"]),
);

const PackageScriptUsageSchema = Schema.Struct({
  // 0 when never run.
  lastUsed: Schema.Natural,
  // Runs within the launcher's rolling-frequency window.
  recentCount: Schema.Natural,
});
export type PackageScriptUsage = typeof PackageScriptUsageSchema.Type;

// Each script's name mapped to the one it goes by there ("build" for
// "just build").
const ScriptGroupSchema = Schema.Struct({
  file: Schema.String,
  labels: Schema.Record(Schema.String, Schema.String),
});
export type ScriptGroup = typeof ScriptGroupSchema.Type;

// package.json's by their own names, then "just <recipe>" and
// "make <target>".
export const PackageScriptsResultSchema = Schema.Struct({
  scripts: Schema.Record(Schema.String, Schema.String),
  packageManager: PackageManagerSchema,
  groups: Schema.Array(ScriptGroupSchema),
  usage: Schema.Record(Schema.String, PackageScriptUsageSchema),
  // Project-wide.
  launchRow: Schema.Array(Schema.String),
});
export type PackageScriptsResult = typeof PackageScriptsResultSchema.Type;

export const PackageScriptSortModeSchema = Schema.Literals([
  "manifest",
  "alphabetical",
  "recent",
  "frequent",
  "manual",
]);
export type PackageScriptSortMode = typeof PackageScriptSortModeSchema.Type;

/** @public the wire fixtures read it, through the barrel */
export const PackageScriptsDocSchema = Schema.Struct({
  packageManager: PackageManagerSchema,
  scripts: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      command: Schema.String,
      file: Schema.String,
      label: Schema.String,
    }),
  ),
  usage: Schema.Record(Schema.String, PackageScriptUsageSchema),
  sort: PackageScriptSortModeSchema,
  order: Schema.Array(Schema.String),
});

export type PackageScriptsDoc = typeof PackageScriptsDocSchema.Type;

export const RunPackageScriptPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  scriptName: Schema.NonEmptyString,
});

export const SetPackageScriptSortPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  mode: PackageScriptSortModeSchema,
});

// A client from before "manual" has no case for it, so getSort answers
// it only to a caller that says it knows the mode.
export const GetPackageScriptSortPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  knowsManual: Schema.optional(Schema.Boolean),
});

// Project-wide while scripts are per worktree: a name a worktree lacks
// is skipped, and a script it doesn't name trails in file order.
export const PackageScriptOrderSchema = Schema.Array(Schema.NonEmptyString);

export const SetPackageScriptOrderPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  arranged: PackageScriptOrderSchema,
});

export const SetPackageScriptLaunchRowPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  scriptName: Schema.NonEmptyString,
  onRow: Schema.Boolean,
});

export const CancelScriptPayloadSchema = Schema.Struct({
  runId: Schema.NonEmptyString,
});

// As xterm encodes them.
export const WriteScriptPayloadSchema = Schema.Struct({
  runId: Schema.NonEmptyString,
  data: Schema.String,
});

export const ResizeScriptPayloadSchema = Schema.Struct({
  runId: Schema.NonEmptyString,
  cols: PositiveInt,
  rows: PositiveInt,
});

const LifecycleSlotSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("setup") }),
  Schema.Struct({ kind: Schema.Literal("teardown") }),
  Schema.Struct({
    kind: Schema.Literal("portPool"),
    phase: Schema.Literals(["provision", "release"]),
  }),
]);

// stdout and stderr share the PTY, so "data" is in true interleave
// order. "exit" is null when a signal killed it.
export const ScriptEventSchema = Schema.Union([
  Schema.Struct({
    runId: Schema.String,
    kind: Schema.Literal("data"),
    data: Schema.String,
  }),
  Schema.Struct({
    runId: Schema.String,
    kind: Schema.Literal("exit"),
    code: Schema.NullOr(Schema.Finite),
  }),
  Schema.Struct({
    runId: Schema.String,
    kind: Schema.Literal("error"),
    data: Schema.String,
  }),
  // `pid` is what the host signals to stop the run, and `command` what the
  // next boot's sweep knows it by.
  Schema.Struct({
    runId: Schema.String,
    kind: Schema.Literal("started"),
    projectId: Schema.String,
    worktreeId: Schema.String,
    pid: Schema.optional(PositiveInt),
    command: Schema.optional(Schema.String),
    slot: LifecycleSlotSchema,
  }),
]);
export type ScriptEvent = typeof ScriptEventSchema.Type;

const ScriptRunSlotSchema = Schema.Union([
  ...LifecycleSlotSchema.members,
  Schema.Struct({ kind: Schema.Literal("package"), name: Schema.String }),
]);
export type ScriptRunSlot = typeof ScriptRunSlotSchema.Type;
export type LifecycleSlot = typeof LifecycleSlotSchema.Type;

export function lifecycleSlot(script: ScriptName): LifecycleSlot {
  switch (script) {
    case "setup":
    case "teardown":
      return { kind: script };
    case "port-pool-provision":
      return { kind: "portPool", phase: "provision" };
    case "port-pool-release":
      return { kind: "portPool", phase: "release" };
  }
}

export function lifecycleScriptName(slot: LifecycleSlot): ScriptName {
  return slot.kind === "portPool" ? `port-pool-${slot.phase}` : slot.kind;
}

export function runScriptName(slot: ScriptRunSlot): string {
  return slot.kind === "package" ? slot.name : lifecycleScriptName(slot);
}

// The same in a run's output and for a start the host refused.
export function scriptErrorLine(message: string): string {
  return `\r\n\x1b[31m${message}\x1b[0m\r\n`;
}

// Whoever started it, for a window that never saw the start. `interactive`:
// it owns a PTY keystrokes can reach.
const RunningScriptSchema = Schema.Struct({
  runId: Schema.String,
  projectId: Schema.String,
  worktreeId: Schema.String,
  slot: ScriptRunSlotSchema,
  startedAt: Schema.Natural,
  interactive: Schema.Boolean,
});
export type RunningScript = typeof RunningScriptSchema.Type;

// How a run ended. It stays listed until its slot runs again, it is cleared,
// or its worktree goes, so every window can say how it went.
const EndedScriptSchema = Schema.Struct({
  ...RunningScriptSchema.fields,
  code: Schema.NullOr(Schema.Finite),
  endedAt: Schema.Natural,
});
export type EndedScript = typeof EndedScriptSchema.Type;

export const RunningScriptsSchema = Schema.Struct({
  runs: Schema.Array(RunningScriptSchema),
  ended: Schema.Array(EndedScriptSchema),
});
export type RunningScripts = typeof RunningScriptsSchema.Type;

export const FollowScriptPayloadSchema = Schema.Struct({
  runId: Schema.NonEmptyString,
  // The seq of the last chunk the caller holds.
  after: Schema.optional(Schema.Natural),
});

// A run's output, shaped like a terminal's. History is what came after
// `after` when the host still holds it, else all it holds with `reset`. The
// feed ends after `exit`, and at once for a run the host does not know.
export const ScriptFeedEventSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("history"),
    data: Schema.String,
    seq: Schema.Natural,
    reset: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("output"),
    data: Schema.String,
    seq: Schema.Natural,
  }),
  Schema.Struct({
    kind: Schema.Literal("exit"),
    code: Schema.NullOr(Schema.Finite),
  }),
]);
export type ScriptFeedEvent = typeof ScriptFeedEventSchema.Type;

// The renderer has no other way to explain why a dev server went down.
export const RemovedWorktreeScriptsSchema = Schema.Struct({
  worktreeId: Schema.String,
  worktreeName: Schema.String,
  scriptCount: PositiveInt,
});
export type RemovedWorktreeScripts = typeof RemovedWorktreeScriptsSchema.Type;

// Drained once by the renderer: those runs' consoles died with the
// session that started them.
export const OrphanScriptReportSchema = Schema.Struct({
  stopped: Schema.Natural,
});
export type OrphanScriptReport = typeof OrphanScriptReportSchema.Type;
