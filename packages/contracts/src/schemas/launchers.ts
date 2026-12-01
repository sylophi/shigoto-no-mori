import * as Schema from "effect/Schema";
import { WorktreeScopedPayloadSchema } from "./payloads.ts";

export const DetectedLauncherSchema = Schema.Struct({
  kind: Schema.Literal("detected"),
  id: Schema.String,
  label: Schema.String,
  available: Schema.Boolean,
  editor: Schema.optional(Schema.Boolean),
});
export type DetectedLauncher = typeof DetectedLauncherSchema.Type;

const CustomLauncherSchema = Schema.Struct({
  kind: Schema.Literal("custom"),
  id: Schema.String,
  label: Schema.String,
});

// A launcher id is "<kind>:<id>".
export type LauncherKind = "app" | "custom";

function launcherIdFor(kind: LauncherKind, id: string): string {
  return `${kind}:${id}`;
}

export function parseLauncherId(
  launcherId: string,
): { kind: LauncherKind; id: string } | null {
  const separator = launcherId.indexOf(":");
  if (separator < 0) return null;
  const kind = launcherId.slice(0, separator);
  if (kind !== "app" && kind !== "custom") return null;
  return { kind, id: launcherId.slice(separator + 1) };
}

// In the order Settings lists them.
const TERMINAL_IDS = [
  "terminal",
  "iterm",
  "ghostty",
  "cmux",
  "windows-terminal",
  "powershell",
] as const;

export const TERMINAL_CHOICES = ["app", ...TERMINAL_IDS] as const;
export const TerminalIdSchema = Schema.Literals(TERMINAL_IDS);
export type TerminalId = typeof TerminalIdSchema.Type;

export const installedTerminals = (
  detected: readonly DetectedLauncher[],
): { id: TerminalId; entry: DetectedLauncher }[] =>
  TERMINAL_IDS.flatMap((id) => {
    const entry = detected.find(
      (d) => d.available && d.id === launcherIdFor("app", id),
    );
    return entry === undefined ? [] : [{ id, entry }];
  });

export const LauncherEntrySchema = Schema.Union([
  DetectedLauncherSchema,
  CustomLauncherSchema,
]);
export type LauncherEntry = typeof LauncherEntrySchema.Type;

export const LaunchPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  launcherId: Schema.NonEmptyString,
});

export const LaunchedSchema = Schema.Struct({
  terminalId: Schema.optional(Schema.String),
});
export type Launched = typeof LaunchedSchema.Type;

// Relative to the worktree's root.
export const OpenFilePayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  path: Schema.NonEmptyString,
});

const LaunchToolMenuEntrySchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});
export type LaunchToolMenuEntry = typeof LaunchToolMenuEntrySchema.Type;

export const SetLaunchToolsEnabledPayloadSchema = Schema.Struct({
  enabled: Schema.Boolean,
  // When enabling, the renderer passes the exact entries it's showing so
  // ⌘1..⌘9 always mirror the visible launcher row. Omit when disabling.
  entries: Schema.optional(Schema.Array(LaunchToolMenuEntrySchema)),
});

// As Electron accelerators. An action left out has none.
export const SetMenuChordsPayloadSchema = Schema.Struct({
  chords: Schema.Record(Schema.String, Schema.String),
});
