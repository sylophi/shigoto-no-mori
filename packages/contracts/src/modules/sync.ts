import { MIRROR_VERSION } from "../protocol.ts";
import * as Schema from "effect/Schema";
import { MIRROR_IGNORES_LIMIT } from "../mirrorIgnores.ts";
import { isFullRefName } from "../predicates/refName.ts";
import { isSafeRelPath } from "../predicates/relPath.ts";
import { defineContract, invoke, gatedBy, view } from "../contract.ts";
import { DeviceIdSchema } from "../hubProtocol.ts";
import {
  CloneFolderNameSchema,
  CommitHashSchema,
  CreatePhaseSchema,
  FilesBroughtSchema,
  GitRefNameSchema,
  ProjectSchema,
  VoidSchema,
  WorktreeDirNameSchema,
  WorktreeIdSchema,
  WorktreeSchema,
} from "../schemas/index.ts";
import { HexId32Schema } from "../schemas/hexId.ts";
import { strict } from "../schemas/strict.ts";

export const SyncBundleRefSchema = Schema.String.check(
  Schema.makeFilter(
    (ref: string) =>
      (/^refs\/(heads|remotes)\//.test(ref) && isFullRefName(ref)) ||
      /^refs\/shigomori\/(dirty|index)\/[0-9a-f]{12}$/.test(ref) ||
      "Ref outside the sync allowlist",
  ),
);
const isSyncBundleRef = Schema.is(SyncBundleRefSchema);

export const SyncLandingRefSchema = Schema.String.check(
  Schema.makeFilter(
    (ref: string) =>
      (ref.startsWith("refs/shigomori/") && isFullRefName(ref)) ||
      "Ref outside the app's namespace",
  ),
);

// Teardown compares trees because capture commits are non-deterministic.
export const SyncCaptureSchema = strict(
  Schema.Struct({
    captured: Schema.Boolean,
    commit: Schema.optional(CommitHashSchema),
    tree: Schema.optional(CommitHashSchema),
  }),
);
export type SyncCapture = typeof SyncCaptureSchema.Type;

const SyncIgnoredPathsPayloadSchema = strict(
  Schema.Struct({
    projectId: Schema.NonEmptyString,
    worktreeId: WorktreeIdSchema,
  }),
);

export const SYNC_IGNORED_PATHS_LIMIT = 32;
const SyncIgnoredPathsResultSchema = strict(
  Schema.Struct({
    paths: Schema.Array(Schema.String).check(
      Schema.isMaxLength(SYNC_IGNORED_PATHS_LIMIT),
    ),
    total: Schema.Natural,
    patterns: Schema.Array(Schema.String).check(
      Schema.isMaxLength(MIRROR_IGNORES_LIMIT),
    ),
  }),
);
export type SyncIgnoredPathsResult = typeof SyncIgnoredPathsResultSchema.Type;

const SyncWorktreeFolderPayloadSchema = strict(
  Schema.Struct({
    ...SyncIgnoredPathsPayloadSchema.struct.fields,
    relative: Schema.String.check(
      Schema.makeFilter(
        (relative: string) =>
          isSafeRelPath(relative) || "Path must stay within the worktree",
      ),
    ),
    // Mark rule-matched directories ignored even when they contain tracked
    // files.
    ruleIgnored: Schema.Boolean,
  }),
);
const SyncWorktreeFolderEntrySchema = strict(
  Schema.Struct({
    name: Schema.NonEmptyString,
    isDirectory: Schema.Boolean,
    ignored: Schema.Boolean,
  }),
);
export type SyncWorktreeFolderEntry = typeof SyncWorktreeFolderEntrySchema.Type;

export const MirrorIgnoreModeSchema = Schema.Literals([
  "everything",
  "gitignored",
  "custom",
  "bring",
]);
export type MirrorIgnoreMode = typeof MirrorIgnoreModeSchema.Type;
const MirrorIgnorePatternSchema = Schema.String.check(
  Schema.isBetweenLength(1, 1024),
  Schema.makeFilter(
    (pattern: string) =>
      !/[\r\n]/.test(pattern) || "Ignore pattern must be one line",
  ),
);
export const MirrorIgnoresSchema = Schema.Array(
  MirrorIgnorePatternSchema,
).check(Schema.isMaxLength(MIRROR_IGNORES_LIMIT));

export function pullBringsIgnoredFiles(
  mode: MirrorIgnoreMode | undefined,
): mode is Exclude<MirrorIgnoreMode, "gitignored"> {
  return mode !== undefined && mode !== "gitignored";
}

export const SyncCloneIntoSchema = strict(
  Schema.Struct({
    parentDir: Schema.NonEmptyString,
    name: CloneFolderNameSchema,
  }),
);
export type SyncCloneInto = typeof SyncCloneIntoSchema.Type;

const SyncCloneDestinationPayloadSchema = strict(
  Schema.Struct({
    cloneInto: SyncCloneIntoSchema,
    identity: Schema.NullOr(Schema.String),
  }),
);
const SyncCloneDestinationSchema = Schema.Literals([
  "free",
  "taken",
  "same-repo",
]);
export type SyncCloneDestination = typeof SyncCloneDestinationSchema.Type;

export const SyncPullWorktreePayloadSchema = strict(
  Schema.Struct({
    sourceDeviceId: DeviceIdSchema,
    sourceProjectId: Schema.NonEmptyString,
    sourceWorktreeId: WorktreeIdSchema,
    sourceIdentity: Schema.NonEmptyString,
    branch: GitRefNameSchema.check(
      Schema.makeFilter(
        (name: string) =>
          isSyncBundleRef(`refs/heads/${name}`) ||
          "Branch name outside the sync allowlist",
      ),
    ),
    worktreeName: Schema.optional(WorktreeDirNameSchema),
    // Absent means true.
    runSetup: Schema.optional(Schema.Boolean),
    ignoreMode: Schema.optional(MirrorIgnoreModeSchema),
    ignores: Schema.optional(MirrorIgnoresSchema),
    // Ignored when a local project already matches.
    cloneInto: Schema.optional(SyncCloneIntoSchema),
  }),
);

export const SyncPullStepSchema = Schema.Literals([
  "clone",
  "capture",
  "transfer",
  "create",
  "apply",
  "files",
]);
export type SyncPullStep = typeof SyncPullStepSchema.Type;

export const SyncPullProgressSchema = strict(
  Schema.Struct({
    sourceWorktreeId: WorktreeIdSchema,
    step: SyncPullStepSchema,
    bytes: Schema.optional(Schema.Natural),
    totalBytes: Schema.optional(Schema.Natural),
    createPhase: Schema.optional(CreatePhaseSchema),
    worktreeId: Schema.optional(WorktreeIdSchema),
  }),
);
export type SyncPullProgress = typeof SyncPullProgressSchema.Type;

// The JSON lines a move's two ends trade on the byte channel that
// openSource and receiveWorktree hand over. The destination asks, the
// source answers each ask with one line, and a bundle's bytes follow its
// header raw.
const SyncSourceTipAskSchema = strict(
  Schema.Struct({
    ask: Schema.Literal("tip"),
    branch: SyncPullWorktreePayloadSchema.struct.fields.branch,
  }),
);
const SyncSourceCaptureAskSchema = strict(
  Schema.Struct({ ask: Schema.Literal("capture") }),
);
const SyncSourceCloneAskSchema = strict(
  Schema.Struct({ ask: Schema.Literal("clone") }),
);
const SyncSourceBundleAskSchema = strict(
  Schema.Struct({
    ask: Schema.Literal("bundle"),
    refs: Schema.Array(SyncBundleRefSchema).check(
      Schema.isBetweenLength(1, 64),
    ),
    haves: Schema.Array(CommitHashSchema).check(Schema.isMaxLength(256)),
  }),
);
export const SyncSourceAskSchema = Schema.Union([
  SyncSourceTipAskSchema,
  SyncSourceCaptureAskSchema,
  SyncSourceCloneAskSchema,
  SyncSourceBundleAskSchema,
]);
export type SyncSourceAsk = typeof SyncSourceAskSchema.Type;

const SyncSourceOkSchema = strict(Schema.Struct({ ok: Schema.Unknown }));
const SyncSourceErrorSchema = strict(Schema.Struct({ error: Schema.String }));
const SyncSourceBundleHeaderSchema = strict(
  Schema.Struct({
    bundle: strict(Schema.Struct({ bytes: Schema.Natural })),
  }),
);
export const SyncSourceAnswerSchema = Schema.Union([
  SyncSourceOkSchema,
  SyncSourceErrorSchema,
  SyncSourceBundleHeaderSchema,
]);

// What `ok` holds, by ask. A bundle ask is answered by its header.
export const SyncSourceTipSchema = strict(
  Schema.Struct({
    commit: Schema.NullOr(CommitHashSchema),
  }),
);
export const SyncSourceCloneFactsSchema = strict(
  Schema.Struct({
    branch: GitRefNameSchema,
    ref: SyncBundleRefSchema,
    remoteUrl: Schema.NullOr(Schema.String),
  }),
);
export type SyncSourceCloneFacts = typeof SyncSourceCloneFactsSchema.Type;

// Every line and answer above, sampled in this module's wire samples.
/** @public the wire fixtures find it by its name */
export const syncSourceLines = {
  tipAsk: SyncSourceTipAskSchema,
  captureAsk: SyncSourceCaptureAskSchema,
  cloneAsk: SyncSourceCloneAskSchema,
  bundleAsk: SyncSourceBundleAskSchema,
  ok: SyncSourceOkSchema,
  error: SyncSourceErrorSchema,
  bundleHeader: SyncSourceBundleHeaderSchema,
  tip: SyncSourceTipSchema,
  capture: SyncCaptureSchema,
  cloneFacts: SyncSourceCloneFactsSchema,
};

export const SyncPullWorktreeResultSchema = strict(
  Schema.Struct({
    worktree: WorktreeSchema,
    // captured && !dirtyApplied means the worktree landed but the dirty capture
    // stayed parked.
    captured: Schema.Boolean,
    dirtyApplied: Schema.Boolean,
    files: Schema.optional(FilesBroughtSchema),
    cloned: Schema.optional(ProjectSchema),
  }),
);
export type SyncPullWorktreeResult = typeof SyncPullWorktreeResultSchema.Type;

// A transfer answers as a stream: its progress, then its result. Ending the
// stream cancels it.
export const transferEvents = <Result extends Schema.Top>(result: Result) =>
  Schema.Union([
    Schema.TaggedStruct("progress", { progress: SyncPullProgressSchema }),
    Schema.TaggedStruct("result", { result }),
  ]);

const pullFields = SyncPullWorktreePayloadSchema.struct.fields;
export const SyncSendWorktreePayloadSchema = strict(
  Schema.Struct({
    targetDeviceId: DeviceIdSchema,
    projectId: Schema.NonEmptyString,
    worktreeId: WorktreeIdSchema,
    runSetup: pullFields.runSetup,
    ignoreMode: pullFields.ignoreMode,
    ignores: pullFields.ignores,
    cloneInto: pullFields.cloneInto,
  }),
);

const ChannelIdSchema = HexId32Schema;

const SyncOpenSourcePayloadSchema = strict(
  Schema.Struct({
    projectId: Schema.NonEmptyString,
    worktreeId: WorktreeIdSchema,
    channelId: ChannelIdSchema,
  }),
);

const SyncReceiptSchema = strict(
  Schema.Struct({
    branch: GitRefNameSchema,
    branchTip: CommitHashSchema,
    captured: Schema.Boolean,
    dirtyApplied: Schema.Boolean,
    captureTree: Schema.optional(CommitHashSchema),
  }),
);
export type SyncReceipt = typeof SyncReceiptSchema.Type;

const SyncCheckoutSchema = strict(
  Schema.Struct({
    autocrlf: Schema.Literals(["true", "input", "false"]),
    eol: Schema.Literals(["lf", "crlf"]),
    symlinks: Schema.Boolean,
    tracksSymlinks: Schema.Boolean,
  }),
);
export type SyncCheckout = typeof SyncCheckoutSchema.Type;

const SyncReceiveWorktreePayloadSchema = strict(
  Schema.Struct({
    identity: Schema.NonEmptyString,
    branch: pullFields.branch,
    worktreeName: pullFields.worktreeName,
    // Override branch for the created copy (e.g. mirror/<branch> for primary).
    landBranch: Schema.optional(GitRefNameSchema),
    sourceWorktreeId: WorktreeIdSchema,
    runSetup: pullFields.runSetup,
    ignoreMode: pullFields.ignoreMode,
    ignores: pullFields.ignores,
    cloneInto: pullFields.cloneInto,
    checkout: Schema.optional(SyncCheckoutSchema),
    channelId: ChannelIdSchema,
  }),
);
const { files: _files, ...receiveResultFields } =
  SyncPullWorktreeResultSchema.struct.fields;
const SyncReceiveWorktreeResultSchema = strict(
  Schema.Struct({
    ...receiveResultFields,
    receipt: SyncReceiptSchema,
  }),
);

const SyncReceiveBundlePayloadSchema = strict(
  Schema.Struct({
    projectId: Schema.NonEmptyString,
    refs: Schema.Array(SyncBundleRefSchema).check(
      Schema.isBetweenLength(1, 64),
    ),
    haves: Schema.Array(CommitHashSchema).check(Schema.isMaxLength(256)),
    channelId: ChannelIdSchema,
  }),
);
const SyncFetchedSchema = strict(
  Schema.Struct({
    fetched: Schema.Array(
      strict(Schema.Struct({ ref: Schema.String, commit: CommitHashSchema })),
    ),
  }),
);

const SyncTeardownSourceResultSchema = strict(
  Schema.Struct({
    sourceRemoved: Schema.Boolean,
    sourceError: Schema.optional(Schema.String),
  }),
);
export type SyncTeardownSourceResult =
  typeof SyncTeardownSourceResultSchema.Type;

const SyncMoveDirectionSchema = Schema.Literals(["pull", "send"]);
const SyncMoveRefSchema = strict(
  Schema.Struct({
    direction: SyncMoveDirectionSchema,
    deviceId: DeviceIdSchema,
    projectId: Schema.NonEmptyString,
    worktreeId: WorktreeIdSchema,
  }),
);
export type SyncMoveRef = typeof SyncMoveRefSchema.Type;

const QueuedPathsSchema = Schema.Array(Schema.String).check(
  Schema.isMaxLength(MIRROR_IGNORES_LIMIT),
);
const SyncQueuedRuleSchema = strict(
  Schema.Struct({
    base: Schema.Literals(["everything", "gitignored"]),
    leftOut: QueuedPathsSchema,
    brought: QueuedPathsSchema,
  }),
);

export const SyncSourceFateSchema = Schema.Literals([
  "keep",
  "shelve",
  "teardown",
]);
export type SyncSourceFate = typeof SyncSourceFateSchema.Type;

export const SyncSourceOutcomeSchema = strict(
  Schema.Struct({
    fate: SyncSourceFateSchema,
    // The transfer stands either way.
    done: Schema.Boolean,
    error: Schema.optional(Schema.String),
  }),
);

// A mirror start answers with its session, a transplant with what became of
// its source.
const SyncTransferResultSchema = strict(
  Schema.Struct({
    ...SyncPullWorktreeResultSchema.struct.fields,
    session: Schema.optional(Schema.String),
    // True when a Windows original tracks CRLF shebang scripts on a
    // non-Windows copy.
    crlfScripts: Schema.optional(Schema.Boolean),
    source: Schema.optional(SyncSourceOutcomeSchema),
  }),
);
export type SyncTransferResult = typeof SyncTransferResultSchema.Type;

export const queuedMoveKey = (ref: SyncMoveRef): string =>
  ref.direction === "pull"
    ? `pull:${ref.deviceId}:${ref.worktreeId}`
    : `send:${ref.worktreeId}`;

const SyncQueueMovePayloadSchema = strict(
  Schema.Struct({
    ...SyncMoveRefSchema.struct.fields,
    kind: Schema.Literals(["transplant", "mirror"]),
    branch: GitRefNameSchema,
    identity: Schema.NonEmptyString,
    rule: SyncQueuedRuleSchema,
    runSetup: Schema.Boolean,
    cloneInto: Schema.optional(SyncCloneIntoSchema),
    source: Schema.optional(SyncSourceFateSchema),
  }),
);
export type SyncQueueMovePayload = typeof SyncQueueMovePayloadSchema.Type;

const SyncQueuedStateSchema = Schema.Union([
  strict(Schema.Struct({ status: Schema.Literal("waiting") })),
  strict(Schema.Struct({ status: Schema.Literal("running") })),
  strict(
    Schema.Struct({ status: Schema.Literal("failed"), error: Schema.String }),
  ),
  strict(
    Schema.Struct({
      status: Schema.Literal("done"),
      landed: strict(
        Schema.Struct({
          deviceId: DeviceIdSchema,
          projectId: Schema.NonEmptyString,
          worktreeId: WorktreeIdSchema,
        }),
      ),
      sourceError: Schema.optional(Schema.String),
    }),
  ),
]);

const SyncQueuedMoveSchema = strict(
  Schema.Struct({
    ...SyncQueueMovePayloadSchema.struct.fields,
    state: SyncQueuedStateSchema,
  }),
);
export type SyncQueuedMove = typeof SyncQueuedMoveSchema.Type;

// Lets the sender skip refs whose tip the receiver already has (git bundle
// create drops them silently).
const SYNC_HAS_COMMITS_LIMIT = 64;
const SyncHasCommitsPayloadSchema = strict(
  Schema.Struct({
    projectId: Schema.NonEmptyString,
    commits: Schema.Array(CommitHashSchema).check(
      Schema.isBetweenLength(1, SYNC_HAS_COMMITS_LIMIT),
    ),
  }),
);

const SyncHasCommitsResultSchema = strict(
  Schema.Struct({
    present: Schema.Array(CommitHashSchema),
  }),
);

export const syncContract = defineContract(
  "sync",
  { scope: "host", version: MIRROR_VERSION },
  invoke(
    "worktreeFolder",
    SyncWorktreeFolderPayloadSchema,
    Schema.Array(SyncWorktreeFolderEntrySchema),
    gatedBy("browseFiles"),
  ),
  invoke(
    "ignoredPaths",
    SyncIgnoredPathsPayloadSchema,
    SyncIgnoredPathsResultSchema,
    gatedBy("browseFiles"),
  ),
  invoke(
    "allIgnoredPaths",
    SyncIgnoredPathsPayloadSchema,
    Schema.Array(Schema.String),
    gatedBy("browseFiles"),
  ),
  invoke(
    "ignoredRepos",
    SyncIgnoredPathsPayloadSchema,
    Schema.Array(Schema.String),
    gatedBy("browseFiles"),
  ),
  invoke(
    "cloneDestination",
    SyncCloneDestinationPayloadSchema,
    SyncCloneDestinationSchema,
    gatedBy("browseFiles"),
  ),
  invoke(
    "hasCommits",
    SyncHasCommitsPayloadSchema,
    SyncHasCommitsResultSchema,
    gatedBy("browseFiles"),
  ),
  invoke(
    "openSource",
    SyncOpenSourcePayloadSchema,
    VoidSchema,
    gatedBy("browseFiles"),
  ),
  view(
    "receiveWorktree",
    SyncReceiveWorktreePayloadSchema,
    transferEvents(SyncReceiveWorktreeResultSchema),
    gatedBy("changeCode"),
  ),
  invoke(
    "receiveBundle",
    SyncReceiveBundlePayloadSchema,
    SyncFetchedSchema,
    gatedBy("changeCode"),
  ),
  // gated: true keeps the web client from calling these.
  view(
    "transfer",
    SyncQueueMovePayloadSchema,
    transferEvents(SyncTransferResultSchema),
    { remote: false, gated: true },
  ),
  invoke("teardownSource", SyncMoveRefSchema, SyncTeardownSourceResultSchema, {
    remote: false,
    gated: true,
  }),
  view("queued", VoidSchema, Schema.Array(SyncQueuedMoveSchema), {
    remote: false,
  }),
  invoke("queueMove", SyncQueueMovePayloadSchema, VoidSchema, {
    remote: false,
    gated: true,
  }),
  invoke("dropQueuedMove", SyncMoveRefSchema, VoidSchema, {
    remote: false,
    gated: true,
  }),
);
