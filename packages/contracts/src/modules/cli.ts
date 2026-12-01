import * as Schema from "effect/Schema";
import { defineContract, invoke, gatedBy } from "../contract.ts";
import { VoidSchema } from "../schemas/index.ts";

// foreign: not ours, replaced only with force.
const CliStatusSchema = Schema.Struct({
  name: Schema.String,
  aliasName: Schema.String,
  binDir: Schema.String,
  // A launcher in binDir on Windows, with binDir added to PATH.
  commandPath: Schema.String,
  placement: Schema.Literals(["link", "launcher"]),
  state: Schema.Literals(["installed", "stale", "missing", "foreign"]),
  foreignPaths: Schema.Array(Schema.String),
  onPath: Schema.Boolean,
});
export type CliStatus = typeof CliStatusSchema.Type;

// modified: our markers around content we didn't write, never touched.
const ShellHookStateSchema = Schema.Struct({
  shell: Schema.String,
  path: Schema.String,
  state: Schema.Literals(["installed", "missing", "modified"]),
});

const ShellIntegrationStatusSchema = Schema.Struct({
  // Resolved app-side: a Finder-launched app may not have $SHELL.
  interactiveShell: Schema.NullOr(Schema.String),
  shells: Schema.Array(ShellHookStateSchema),
});
export type ShellIntegrationStatus = typeof ShellIntegrationStatusSchema.Type;

// The engine's doctor owns every word. Only the fields the app reads are
// declared.
const DoctorFindingSchema = Schema.Struct({
  group: Schema.String,
  id: Schema.String,
  title: Schema.String,
  status: Schema.Literals(["ok", "warn", "fail"]),
  detail: Schema.String,
  fix: Schema.optional(Schema.String),
  repairable: Schema.optional(Schema.Boolean),
});
export type DoctorFinding = typeof DoctorFindingSchema.Type;

const DoctorReportSchema = Schema.Struct({
  summary: Schema.Struct({
    ok: Schema.Finite,
    warn: Schema.Finite,
    fail: Schema.Finite,
  }),
  repaired: Schema.Array(Schema.String),
  repairFailed: Schema.Array(Schema.String),
  checks: Schema.Array(DoctorFindingSchema),
});
export type DoctorReport = typeof DoctorReportSchema.Type;

// The status reads ride the grant too: they name the host's home, bin dir and
// rc files.
const gated = gatedBy("changeApp");

export const cliContract = defineContract(
  "cli",
  { scope: "host", version: 2 },
  invoke("status", VoidSchema, CliStatusSchema, gated),
  invoke(
    "install",
    Schema.Struct({ force: Schema.Boolean }),
    CliStatusSchema,
    gated,
  ),
  invoke("uninstall", VoidSchema, CliStatusSchema, gated),
  invoke("shellStatus", VoidSchema, ShellIntegrationStatusSchema, gated),
  invoke("shellInstall", VoidSchema, ShellIntegrationStatusSchema, gated),
  invoke("shellUninstall", VoidSchema, ShellIntegrationStatusSchema, gated),
  invoke("doctor", VoidSchema, DoctorReportSchema, gated),
  invoke("doctorFix", VoidSchema, DoctorReportSchema, gated),
);
