import { MIRROR_VERSION } from "../protocol.ts";
import { pluralize } from "../words.ts";
import * as Schema from "effect/Schema";
import {
  push,
  defineContract,
  invoke,
  view,
  gatedBy,
  ungated,
} from "../contract.ts";
import { broughtPaths } from "../mirrorIgnores.ts";
import {
  type MirrorIgnoreMode,
  MirrorIgnoreModeSchema,
  MirrorIgnoresSchema,
  SyncLandingRefSchema,
  SyncPullWorktreePayloadSchema,
  SyncPullWorktreeResultSchema,
  SyncSendWorktreePayloadSchema,
} from "./sync.ts";
import {
  CommitHashSchema,
  GitRefNameSchema,
  VoidSchema,
  WorktreeIdSchema,
} from "../schemas/index.ts";
import { HexId32Schema } from "../schemas/hexId.ts";
import { strict } from "../schemas/strict.ts";
import { errorMessageOf } from "../errors.ts";

const MirrorSessionIdSchema = Schema.String.check(
  Schema.isBetweenLength(1, 128),
);

// Label rather than field because peers parse sessions strictly.
export const MIRROR_LABEL_MODE = "mode";
// Prior session replaced by an ignore change so the host can end it if it
// outlived re-open.
export const MIRROR_LABEL_REPLACES = "replaces";
export function isHaltedStatus(status: string): status is MirrorHaltedStatus {
  return status.startsWith("halted-");
}

export function describeIgnores(mode: MirrorIgnoreMode, count: number): string {
  const paths = pluralize(count, "path");
  switch (mode) {
    case "everything":
      return "Nothing left out";
    case "gitignored":
      return "Gitignored left out";
    case "custom":
      return `${paths} left out`;
    case "bring":
      return `Gitignored left out, except ${paths}`;
  }
}

export function summarizeIgnores(
  mode: MirrorIgnoreMode,
  ignores: readonly string[],
): string {
  return describeIgnores(
    mode,
    mode === "bring" ? broughtPaths(ignores).length : ignores.length,
  );
}
// Must match file-sync/engine.go's mirrorStatusCodes.
const MirrorStatusSchema = Schema.Literals([
  "disconnected",
  "halted-on-root-emptied",
  "halted-on-root-deletion",
  "halted-on-root-type-change",
  "connecting-local",
  "connecting-remote",
  "watching",
  "scanning",
  "waiting-for-rescan",
  "reconciling",
  "staging-local",
  "staging-remote",
  "transitioning",
  "saving",
  "unknown",
]);
export type MirrorStatus = typeof MirrorStatusSchema.Type;
export type MirrorHaltedStatus = Extract<MirrorStatus, `halted-${string}`>;

export const MIRROR_STATUS_WORDS: Record<MirrorStatus, string> = {
  disconnected: "waiting for the other device",
  "halted-on-root-emptied": "one side's folder was emptied",
  "halted-on-root-deletion": "one side's folder was deleted",
  "halted-on-root-type-change": "one side's folder was replaced by a file",
  "connecting-local": "opening this copy",
  "connecting-remote": "connecting to the other device",
  watching: "watching for changes",
  scanning: "looking for changes",
  "waiting-for-rescan": "waiting to look again",
  reconciling: "working out what changed",
  "staging-local": "receiving files",
  "staging-remote": "sending files",
  transitioning: "applying changes",
  saving: "saving state",
  unknown: "",
};

const MirrorProblemSchema = strict(
  Schema.Struct({
    path: Schema.String,
    error: Schema.String,
  }),
);

const MirrorChangeSchema = strict(
  Schema.Struct({
    path: Schema.String,
    kind: Schema.Literals(["created", "deleted", "modified"]),
  }),
);

const MirrorConflictSchema = strict(
  Schema.Struct({
    root: Schema.String,
    localChanges: Schema.Array(MirrorChangeSchema),
    remoteChanges: Schema.Array(MirrorChangeSchema),
  }),
);

const MirrorStagingSchema = strict(
  Schema.Struct({
    path: Schema.String,
    receivedSize: Schema.Natural,
    expectedSize: Schema.Natural,
  }),
);

const MirrorEndpointStateSchema = strict(
  Schema.Struct({
    connected: Schema.Boolean,
    scanned: Schema.Boolean,
    files: Schema.Natural,
    problems: Schema.Array(MirrorProblemSchema),
    excludedProblems: Schema.Natural,
    staging: Schema.optional(MirrorStagingSchema),
  }),
);

const GitHeadSchema = Schema.Union([
  strict(
    Schema.Struct({ kind: Schema.Literal("branch"), branch: GitRefNameSchema }),
  ),
  strict(Schema.Struct({ kind: Schema.Literal("detached") })),
]);

const TreeHashSchema = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{40,64}$/),
);

export const GitStateCoreSchema = strict(
  Schema.Struct({
    head: GitHeadSchema,
    tip: CommitHashSchema,
    indexTree: TreeHashSchema,
  }),
);

const GitStateSchema = strict(
  Schema.Struct({
    ...GitStateCoreSchema.struct.fields,
    indexCommit: Schema.NullOr(CommitHashSchema),
  }),
);

export const MirrorWorktreePayloadSchema = strict(
  Schema.Struct({
    projectId: Schema.NonEmptyString,
    worktreeId: WorktreeIdSchema,
  }),
);
export type MirrorWorktreePayload = typeof MirrorWorktreePayloadSchema.Type;

const MirrorApplyGitStatePayloadSchema = strict(
  Schema.Struct({
    ...MirrorWorktreePayloadSchema.struct.fields,
    // Expected current state on the receiver. Apply refuses if it changed.
    expect: GitStateCoreSchema,
    state: GitStateCoreSchema,
    sweep: Schema.optional(
      Schema.Array(SyncLandingRefSchema).check(Schema.isMaxLength(8)),
    ),
  }),
);
export type MirrorApplyGitStatePayload =
  typeof MirrorApplyGitStatePayloadSchema.Type;

const GitApplyRefusalSchema = Schema.Union([
  strict(
    Schema.Struct({
      kind: Schema.Literal("operation-in-progress"),
      operation: Schema.String,
    }),
  ),
  strict(Schema.Struct({ kind: Schema.Literal("changed-locally") })),
  strict(Schema.Struct({ kind: Schema.Literal("missing-objects") })),
  strict(
    Schema.Struct({
      kind: Schema.Literal("branch-checked-out"),
      branch: Schema.String,
      path: Schema.String,
    }),
  ),
  strict(
    Schema.Struct({
      kind: Schema.Literal("branch-ahead"),
      branch: Schema.String,
    }),
  ),
]);
export type GitApplyRefusal = typeof GitApplyRefusalSchema.Type;

const MirrorApplyGitStateResultSchema = Schema.Union([
  strict(Schema.Struct({ applied: Schema.Literal(true) })),
  strict(
    Schema.Struct({
      applied: Schema.Literal(false),
      refusal: GitApplyRefusalSchema,
    }),
  ),
]);
export type MirrorApplyGitStateResult =
  typeof MirrorApplyGitStateResultSchema.Type;

const MirrorGitStatusSchema = strict(
  Schema.Struct({
    status: Schema.Literals([
      "synced",
      "following",
      "diverged",
      "blocked",
      "error",
      "off",
    ]),
    detail: Schema.String,
  }),
);
export type MirrorGitStatus = typeof MirrorGitStatusSchema.Type;

export const MirrorSessionSchema = strict(
  Schema.Struct({
    session: MirrorSessionIdSchema,
    name: Schema.String,
    labels: Schema.Record(Schema.String, Schema.String),
    localRoot: Schema.String,
    localProjectId: Schema.String,
    localWorktreeId: Schema.String,
    deviceId: Schema.String,
    projectId: Schema.String,
    worktreeId: Schema.String,
    remoteRoot: Schema.String,
    paused: Schema.Boolean,
    ignores: Schema.Array(Schema.String),
    ignoreMode: MirrorIgnoreModeSchema,
    createdAt: Schema.Natural,
    status: MirrorStatusSchema,
    statusText: Schema.String,
    lastError: Schema.optional(Schema.String),
    successfulCycles: Schema.Natural,
    conflicts: Schema.Array(MirrorConflictSchema),
    excludedConflicts: Schema.Natural,
    local: MirrorEndpointStateSchema,
    remote: MirrorEndpointStateSchema,
    git: Schema.optional(MirrorGitStatusSchema),
    stopping: Schema.optional(Schema.Boolean),
  }),
);
export type MirrorSession = typeof MirrorSessionSchema.Type;

export function mirrorProblemCount(
  ...sides: ReadonlyArray<MirrorSession["local"]>
): number {
  return sides.reduce(
    (count, side) => count + side.problems.length + side.excludedProblems,
    0,
  );
}

// Top-level struct is non-strict so new engine fields do not break the stream.
const {
  localProjectId: _localProjectId,
  ignoreMode: _ignoreMode,
  git: _git,
  stopping: _stopping,
  ...rawSessionFields
} = MirrorSessionSchema.struct.fields;
export const MirrorSessionRawSchema = Schema.Struct(rawSessionFields);
export type MirrorSessionRaw = typeof MirrorSessionRawSchema.Type;

const MirrorServingSchema = strict(
  Schema.Struct({
    channelId: HexId32Schema,
    projectId: Schema.String,
    worktreeId: WorktreeIdSchema,
    peerDeviceId: Schema.String,
    peerWorktreeId: Schema.optional(WorktreeIdSchema),
    since: Schema.Natural,
  }),
);
export type MirrorServing = typeof MirrorServingSchema.Type;

const MirrorStartingSchema = strict(
  Schema.Struct({
    localWorktreeId: WorktreeIdSchema,
    deviceId: Schema.String,
    worktreeId: WorktreeIdSchema,
  }),
);
export type MirrorStarting = typeof MirrorStartingSchema.Type;

const MirrorDaemonStatusSchema = Schema.Literals([
  "stopped",
  "starting",
  "running",
  "unavailable",
  "failing",
]);
export type MirrorDaemonStatus = typeof MirrorDaemonStatusSchema.Type;

export function mirrorEngineBlocker(
  status: MirrorDaemonStatus,
  where = "this device",
  failure?: string,
): string | undefined {
  switch (status) {
    case "running":
      return undefined;
    case "failing":
      return `The mirror engine on ${where} ${failure ?? "stopped"}. It restarts on its own.`;
    case "unavailable":
      return `Mirroring is unavailable on ${where}: the file-sync engine is missing.`;
    case "starting":
      return `The mirror engine on ${where} is still starting. Try again in a moment.`;
    case "stopped":
      return `The mirror engine on ${where} isn't running.`;
  }
}

export function mirrorHereBlocker(
  own: {
    readonly acceptsCommands: boolean;
    readonly sharing: boolean;
  },
  windowless = false,
): string | undefined {
  if (!own.sharing) {
    return windowless
      ? "Turn on sharing here (`devices share on`) to mirror here."
      : "Turn on “Share with other devices” on this device's account page to mirror here.";
  }
  if (!own.acceptsCommands) {
    return windowless
      ? "Turn on control here (`devices control on`) to mirror here."
      : "Turn on “Allow control from other devices” on this device's account page to mirror here.";
  }
  return undefined;
}

const MirrorListResultSchema = strict(
  Schema.Struct({
    daemon: MirrorDaemonStatusSchema,
    daemonFailure: Schema.optional(Schema.String),
    sessions: Schema.Array(MirrorSessionSchema),
    serving: Schema.Array(MirrorServingSchema),
    starting: Schema.Array(MirrorStartingSchema),
  }),
);
export type MirrorListResult = typeof MirrorListResultSchema.Type;

const MirrorStartToPayloadSchema = strict(
  Schema.Struct({
    ...SyncSendWorktreePayloadSchema.struct.fields,
    ignoreMode: MirrorIgnoreModeSchema,
    ignores: MirrorIgnoresSchema,
  }),
);
export type MirrorStartToPayload = typeof MirrorStartToPayloadSchema.Type;

const pullFields = SyncPullWorktreePayloadSchema.struct.fields;
const MirrorStartFromPayloadSchema = strict(
  Schema.Struct({
    sourceDeviceId: pullFields.sourceDeviceId,
    sourceProjectId: pullFields.sourceProjectId,
    sourceWorktreeId: pullFields.sourceWorktreeId,
    runSetup: pullFields.runSetup,
    cloneInto: pullFields.cloneInto,
    ignoreMode: MirrorIgnoreModeSchema,
    ignores: MirrorIgnoresSchema,
  }),
);
export type MirrorStartFromPayload = typeof MirrorStartFromPayloadSchema.Type;

export const MirrorStartToResultSchema = strict(
  Schema.Struct({
    ...SyncPullWorktreeResultSchema.struct.fields,
    session: MirrorSessionIdSchema,
    // True when a Windows original tracks CRLF shebang scripts on a non-Windows
    // copy.
    crlfScripts: Schema.Boolean,
  }),
);

const MirrorSessionPayloadSchema = strict(
  Schema.Struct({
    session: MirrorSessionIdSchema,
  }),
);

const MirrorStopPayloadSchema = strict(
  Schema.Struct({
    ...MirrorSessionPayloadSchema.struct.fields,
    force: Schema.optional(Schema.Boolean),
  }),
);

export function mirrorFilesSettled(
  session: Pick<
    MirrorSession,
    | "paused"
    | "status"
    | "successfulCycles"
    | "conflicts"
    | "excludedConflicts"
    | "local"
    | "remote"
  >,
): boolean {
  return (
    !session.paused &&
    session.status === "watching" &&
    session.successfulCycles > 0 &&
    session.local.connected &&
    session.remote.connected &&
    session.local.staging === undefined &&
    session.remote.staging === undefined &&
    session.conflicts.length === 0 &&
    session.excludedConflicts === 0
  );
}

export function mirrorStopBlocker(
  session: Parameters<typeof mirrorFilesSettled>[0] & {
    git?: MirrorGitStatus | "timed-out";
  },
): string | undefined {
  if (session.paused) return "the mirror is paused";
  if (isHaltedStatus(session.status)) return "the mirror is halted";
  if (!session.local.connected || !session.remote.connected) {
    return "the other device isn't connected";
  }
  const conflicts = session.conflicts.length + session.excludedConflicts;
  if (conflicts > 0) {
    return conflicts === 1
      ? "a file changed on both sides"
      : `${conflicts} files changed on both sides`;
  }
  // Problems cover both read and write errors, so either side may mean edits
  // exist only on the copy.
  const problems = mirrorProblemCount(session.local, session.remote);
  if (problems > 0) {
    return problems === 1
      ? "a file couldn't be copied"
      : `${problems} files couldn't be copied`;
  }
  if (!mirrorFilesSettled(session)) return "files are still syncing";
  if (session.git === "timed-out") return "git didn't finish checking in time";
  switch (session.git?.status) {
    case "synced":
      return undefined;
    case "diverged":
      return "both sides have new commits";
    case "blocked":
    case "error":
      return "git can't follow right now";
    case "following":
      return "git changes are still crossing";
    case "off":
    case undefined:
      return "git hasn't been checked yet";
  }
}

// removedCopy is false when the original was already gone, so the copy is kept.
const MirrorStopResultSchema = Schema.UndefinedOr(
  strict(Schema.Struct({ removedCopy: Schema.Boolean })),
);

const MIRROR_STOP_UNCONFIRMED =
  "The copy is not confirmed in step with the other device";

export function isMirrorStopUnconfirmed(error: unknown): boolean {
  const message = errorMessageOf(error);
  return message.includes(MIRROR_STOP_UNCONFIRMED);
}

const STOP_REFUSAL_TAIL =
  ", so the copy may hold work that exists nowhere else. Let the mirror catch up first, or remove the copy anyway.";

export function mirrorStopRefusal(blocker: string): string {
  return `${MIRROR_STOP_UNCONFIRMED}: ${blocker}${STOP_REFUSAL_TAIL}`;
}

export function mirrorStopRefusalReason(error: unknown): string | undefined {
  const message = errorMessageOf(error);
  const start = message.indexOf(`${MIRROR_STOP_UNCONFIRMED}: `);
  const end = message.indexOf(STOP_REFUSAL_TAIL);
  if (start === -1 || end === -1) return undefined;
  return message.slice(start + MIRROR_STOP_UNCONFIRMED.length + 2, end);
}

export const MIRROR_COPY_STAYED = "The mirror stopped, but the copy";

export function isMirrorCopyStayed(error: unknown): boolean {
  const message = errorMessageOf(error);
  return message.includes(MIRROR_COPY_STAYED);
}

const MirrorOpenStreamPayloadSchema = strict(
  Schema.Struct({
    ...MirrorWorktreePayloadSchema.struct.fields,
    channelId: HexId32Schema,
    peerWorktreeId: Schema.optional(WorktreeIdSchema),
    transfer: Schema.optional(Schema.Literals(["in", "out"])),
  }),
);
export type MirrorOpenStreamPayload = typeof MirrorOpenStreamPayloadSchema.Type;

const MirrorSetIgnoresPayloadSchema = strict(
  Schema.Struct({
    ...MirrorSessionPayloadSchema.struct.fields,
    ignoreMode: MirrorIgnoreModeSchema,
    ignores: MirrorIgnoresSchema,
  }),
);

const MirrorEventKindSchema = Schema.Literals([
  "started",
  "stopped",
  "paused",
  "resumed",
  "ignores-changed",
  "connected",
  "disconnected",
  "halted",
  "error",
  "recovered",
  "conflict",
  "git-diverged",
  "git-blocked",
  "git-error",
  "git-synced",
]);
export type MirrorEventKind = typeof MirrorEventKindSchema.Type;
export const MirrorEventSchema = strict(
  Schema.Struct({
    at: Schema.Natural,
    kind: MirrorEventKindSchema,
    detail: Schema.String,
  }),
);
export type MirrorEvent = typeof MirrorEventSchema.Type;
export const MIRROR_HISTORY_LIMIT = 100;

const MirrorHistoryPayloadSchema = strict(
  Schema.Struct({
    localWorktreeId: WorktreeIdSchema,
  }),
);
const MirrorHistoryResultSchema = strict(
  Schema.Struct({
    events: Schema.Array(MirrorEventSchema).check(
      Schema.isMaxLength(MIRROR_HISTORY_LIMIT),
    ),
  }),
);

export const mirrorContract = defineContract(
  "mirror",
  { scope: "host", version: MIRROR_VERSION },
  invoke("list", VoidSchema, MirrorListResultSchema, ungated),
  view("watch", VoidSchema, MirrorListResultSchema, ungated),
  invoke(
    "startTo",
    MirrorStartToPayloadSchema,
    MirrorStartToResultSchema,
    gatedBy("changeCode"),
  ),
  invoke("startFrom", MirrorStartFromPayloadSchema, MirrorStartToResultSchema, {
    remote: false,
    gated: true,
  }),
  invoke(
    "stop",
    MirrorStopPayloadSchema,
    MirrorStopResultSchema,
    gatedBy("changeCode"),
  ),
  invoke(
    "pause",
    MirrorSessionPayloadSchema,
    VoidSchema,
    gatedBy("changeCode"),
  ),
  invoke(
    "resume",
    MirrorSessionPayloadSchema,
    VoidSchema,
    gatedBy("changeCode"),
  ),
  invoke(
    "setIgnores",
    MirrorSetIgnoresPayloadSchema,
    strict(Schema.Struct({ session: MirrorSessionIdSchema })),
    gatedBy("changeCode"),
  ),
  invoke(
    "history",
    MirrorHistoryPayloadSchema,
    MirrorHistoryResultSchema,
    ungated,
  ),
  invoke(
    "openStream",
    MirrorOpenStreamPayloadSchema,
    VoidSchema,
    gatedBy("changeCode"),
  ),
  // Gated because reading mints the index carrier ref.
  invoke(
    "gitState",
    MirrorWorktreePayloadSchema,
    GitStateSchema,
    gatedBy("browseFiles"),
  ),
  invoke(
    "applyGitState",
    MirrorApplyGitStatePayloadSchema,
    MirrorApplyGitStateResultSchema,
    gatedBy("changeCode"),
  ),
  invoke(
    "resetStaleSizes",
    MirrorWorktreePayloadSchema,
    VoidSchema,
    gatedBy("changeCode"),
  ),
  // Payload omitted when the host has no snapshot ready and expects a re-read.
  push("changed", Schema.UndefinedOr(MirrorListResultSchema), {
    remote: true,
  }),
  push("gitChanged", MirrorWorktreePayloadSchema, {
    remote: true,
  }),
);
