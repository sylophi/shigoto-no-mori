import * as Schema from "effect/Schema";
import {
  push,
  defineContract,
  invoke,
  view,
  gatedBy,
  ungated,
} from "../contract.ts";
import { strict } from "../schemas/strict.ts";
import { SyncPullProgressSchema } from "./sync.ts";
import {
  AddProjectPayloadSchema,
  BranchListSchema,
  CloneFromDevicePayloadSchema,
  ClonedFromDeviceSchema,
  CloneProjectPayloadSchema,
  CreateProjectPayloadSchema,
  ProjectIconSchema,
  ProjectSchema,
  ProjectScopedPayloadSchema,
  RelocateProjectPayloadSchema,
  RemoveProjectPayloadSchema,
  ReorderProjectsPayloadSchema,
  CarryOverCandidateSchema,
  CarryOverListingPayloadSchema,
  CarryOverStatSchema,
  CarryOverStatsPayloadSchema,
  VoidSchema,
  WorktreeIncludeStatusSchema,
} from "../schemas/index.ts";

const CloneProgressSchema = strict(
  Schema.Struct({
    step: Schema.Literals(["remote", "receiving", "resolving", "checkout"]),
    percent: Schema.Natural,
    bytes: Schema.optional(Schema.Natural),
  }),
);
export type CloneProgress = typeof CloneProgressSchema.Type;

const CloneProgressPushSchema = strict(
  Schema.Struct({
    parentDir: Schema.String,
    name: Schema.String,
    progress: CloneProgressSchema,
  }),
);
export type CloneProgressPush = typeof CloneProgressPushSchema.Type;

const CloneFromDeviceProgressSchema = strict(
  Schema.Struct({
    deviceId: Schema.String,
    projectId: Schema.String,
    step: SyncPullProgressSchema.struct.fields.step,
    bytes: SyncPullProgressSchema.struct.fields.bytes,
    totalBytes: SyncPullProgressSchema.struct.fields.totalBytes,
  }),
);
export type CloneFromDeviceProgress = typeof CloneFromDeviceProgressSchema.Type;

export const projectsContract = defineContract(
  "projects",
  { scope: "host", version: 2 },
  invoke("list", VoidSchema, Schema.Array(ProjectSchema), ungated),
  view("watch", VoidSchema, Schema.Array(ProjectSchema), ungated),
  invoke("add", AddProjectPayloadSchema, ProjectSchema, gatedBy("browseFiles")),
  // Runs for as long as the clone does. The wire has no per-call
  // timeout, and the device doing the clone uses its own credentials.
  invoke(
    "clone",
    CloneProjectPayloadSchema,
    ProjectSchema,
    gatedBy("browseFiles"),
  ),
  push("cloneProgress", CloneProgressPushSchema, { remote: true }),
  // Runs for as long as the clone does.
  invoke(
    "cloneFromDevice",
    CloneFromDevicePayloadSchema,
    ClonedFromDeviceSchema,
    gatedBy("browseFiles"),
  ),
  push("cloneFromDeviceProgress", CloneFromDeviceProgressSchema, {
    remote: true,
  }),
  // A new repository with an empty first commit, so its default
  // branch exists for worktrees to branch off.
  invoke(
    "create",
    CreateProjectPayloadSchema,
    ProjectSchema,
    gatedBy("browseFiles"),
  ),
  invoke(
    "remove",
    RemoveProjectPayloadSchema,
    VoidSchema,
    gatedBy("changeApp"),
  ),
  invoke(
    "delete",
    RemoveProjectPayloadSchema,
    VoidSchema,
    gatedBy("changeCode"),
  ),
  // For a project whose repo was moved or renamed by hand.
  invoke(
    "relocate",
    RelocateProjectPayloadSchema,
    ProjectSchema,
    gatedBy("changeApp"),
  ),
  invoke(
    "whereabouts",
    ProjectScopedPayloadSchema,
    Schema.Array(Schema.String),
    gatedBy("browseFiles"),
  ),
  invoke(
    "reorder",
    ReorderProjectsPayloadSchema,
    VoidSchema,
    gatedBy("changeApp"),
  ),
  push("usageBumped", ProjectScopedPayloadSchema, {
    remote: true,
  }),
  view(
    "watchDefaultBranch",
    ProjectScopedPayloadSchema,
    Schema.String,
    ungated,
  ),
  view("watchBranches", ProjectScopedPayloadSchema, BranchListSchema, ungated),
  invoke(
    "pickWorktreeName",
    ProjectScopedPayloadSchema,
    Schema.String,
    ungated,
  ),
  invoke(
    "worktreeIncludeStatus",
    ProjectScopedPayloadSchema,
    WorktreeIncludeStatusSchema,
    ungated,
  ),
  // Named for its first caller. The leave-out preset's picker reads it
  // too, on every device holding the repo, so the name stays for the
  // peers that know it.
  invoke(
    "carryOverListing",
    CarryOverListingPayloadSchema,
    Schema.Array(CarryOverCandidateSchema),
    ungated,
  ),
  invoke(
    "carryOverStats",
    CarryOverStatsPayloadSchema,
    Schema.Record(Schema.String, CarryOverStatSchema),
    ungated,
  ),
  invoke(
    "icon",
    ProjectScopedPayloadSchema,
    Schema.NullOr(ProjectIconSchema),
    ungated,
  ),
  // A window loads only GitHub's image hosts itself (its policy names no
  // other).
  invoke(
    "remoteImage",
    Schema.Struct({ ...ProjectScopedPayloadSchema.fields, url: Schema.String }),
    Schema.String,
    ungated,
  ),
);
