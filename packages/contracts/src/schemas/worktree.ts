import * as Schema from "effect/Schema";
import { isValidWorktreeDirName } from "../predicates/worktreeDirName.ts";
import {
  ProjectScopedPayloadSchema,
  WorktreeScopedPayloadSchema,
} from "./payloads.ts";
import { WorktreeLayoutSchema } from "./config.ts";
import { GitRefNameSchema, isRealBranch } from "./project.ts";

// Hex only to prevent git flag injection and forged log rows. Up to 64 chars
// for sha256 repos.
const COMMIT_HASH_RE = /^[0-9a-f]{4,64}$/;

export const isCommitHash = (value: string): boolean =>
  COMMIT_HASH_RE.test(value);

export const CommitHashSchema = Schema.String.check(
  Schema.isPattern(COMMIT_HASH_RE, { message: "Invalid commit hash" }),
);

export const CommitSummarySchema = Schema.Struct({
  hash: CommitHashSchema,
  subject: Schema.String,
  author: Schema.String,
  date: Schema.String,
  // Counted against the first parent for merge commits.
  additions: Schema.Natural,
  deletions: Schema.Natural,
});
export type CommitSummary = typeof CommitSummarySchema.Type;

const AgentSessionSchema = Schema.Struct({
  harness: Schema.String,
  session: Schema.String,
  state: Schema.Literals(["working", "waiting", "idle"]),
  at: Schema.Finite,
  title: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.String),
  need: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});
export type AgentSession = typeof AgentSessionSchema.Type;

const WorktreeBaseSchema = Schema.Struct({
  ref: Schema.String,
  branch: Schema.String,
});

// Ordered. Phases with no work are skipped.
export const CreatePhaseSchema = Schema.Literals([
  "carryOver",
  "setup",
  "portPoolProvision",
]);
export type CreatePhase = typeof CreatePhaseSchema.Type;

// A create holds its worktree for its phases only.
const WorktreeBusySchema = Schema.Struct({
  kind: Schema.Literals(["create", "remove", "move"]),
  phase: Schema.optional(CreatePhaseSchema),
});
export type WorktreeBusy = typeof WorktreeBusySchema.Type;

export const WorktreeSchema = Schema.Struct({
  id: Schema.String,
  projectId: Schema.NonEmptyString,
  name: Schema.String,
  branch: Schema.String,
  path: Schema.String,
  // Both are 0 when there is no upstream. Check hasUpstream.
  ahead: Schema.Natural,
  behind: Schema.Natural,
  hasUpstream: Schema.Boolean,
  hasRemote: Schema.Boolean,
  divergedClean: Schema.Boolean,
  behindPrimary: Schema.Natural,
  // Commits not on any remote-tracking ref, unlike ahead which only checks
  // upstream.
  unpushedCount: Schema.Natural,
  primaryRef: Schema.optional(Schema.String),
  primaryBranch: Schema.optional(Schema.String),
  base: Schema.optional(WorktreeBaseSchema),
  // Local fast-forward merges are indistinguishable from unused worktrees and
  // read false.
  mergedIntoPrimary: Schema.Boolean,
  // Null when git status failed (not clean, count unknown).
  changedCount: Schema.NullOr(Schema.Natural),
  lastChangeAt: Schema.optional(Schema.Natural),
  createdAt: Schema.optional(Schema.Natural),
  // Newest first, max 4 (3 shown plus 1 overflow sentinel).
  recentCommits: Schema.Array(CommitSummarySchema),
  isPrimary: Schema.Boolean,
  isExternal: Schema.Boolean,
  detached: Schema.Boolean,
  rebasing: Schema.optional(Schema.String),
  shelved: Schema.Boolean,
  autoPull: Schema.Boolean,
  agentWorking: Schema.optional(Schema.Boolean),
  agentSessions: Schema.optional(Schema.Array(AgentSessionSchema)),
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  // What the host is doing to it, which a second change of it is refused for.
  busy: Schema.optional(WorktreeBusySchema),
});
export type Worktree = typeof WorktreeSchema.Type;

/** @public the wire fixtures read it, through the barrel */
export const WorktreeIdentitySchema = Schema.Struct({
  id: WorktreeSchema.fields.id,
  projectId: WorktreeSchema.fields.projectId,
  name: WorktreeSchema.fields.name,
  branch: WorktreeSchema.fields.branch,
  path: WorktreeSchema.fields.path,
  isPrimary: WorktreeSchema.fields.isPrimary,
  isExternal: WorktreeSchema.fields.isExternal,
  detached: WorktreeSchema.fields.detached,
  shelved: WorktreeSchema.fields.shelved,
  autoPull: WorktreeSchema.fields.autoPull,
  agentWorking: WorktreeSchema.fields.agentWorking,
  primaryRef: WorktreeSchema.fields.primaryRef,
  primaryBranch: WorktreeSchema.fields.primaryBranch,
  base: WorktreeSchema.fields.base,
});
export type WorktreeIdentity = typeof WorktreeIdentitySchema.Type;

export type RemoteSyncState =
  | { kind: "detached" }
  | { kind: "synced" }
  | { kind: "publish"; canPublish: boolean }
  | { kind: "ahead"; ahead: number }
  | { kind: "behind"; behind: number }
  | { kind: "pullAndPush"; ahead: number; behind: number }
  | { kind: "diverged"; ahead: number; behind: number };

export function deriveRemoteSyncState(
  worktree: Pick<
    Worktree,
    | "ahead"
    | "behind"
    | "hasUpstream"
    | "hasRemote"
    | "divergedClean"
    | "detached"
    | "branch"
  >,
): RemoteSyncState {
  if (worktree.detached || !isRealBranch(worktree.branch)) {
    return { kind: "detached" };
  }
  if (!worktree.hasUpstream) {
    return { kind: "publish", canPublish: worktree.hasRemote };
  }
  if (worktree.ahead === 0 && worktree.behind === 0) return { kind: "synced" };
  if (worktree.behind === 0) return { kind: "ahead", ahead: worktree.ahead };
  if (worktree.ahead === 0) return { kind: "behind", behind: worktree.behind };
  if (worktree.divergedClean) {
    return {
      kind: "pullAndPush",
      ahead: worktree.ahead,
      behind: worktree.behind,
    };
  }
  return { kind: "diverged", ahead: worktree.ahead, behind: worktree.behind };
}

// Exhaustive without a default so new sync states must choose explicitly.
export function syncWaitsForCleanTree(state: RemoteSyncState): boolean {
  switch (state.kind) {
    case "detached":
    case "synced":
    case "publish":
    case "ahead":
      return false;
    case "behind":
    case "pullAndPush":
    case "diverged":
      return true;
  }
}

export function canRewriteCommits(
  worktree: Pick<Worktree, "unpushedCount">,
  count: number,
): boolean {
  return count <= worktree.unpushedCount;
}

// Must stay aligned with shelf.ts lastTouchedAt.
export function worktreeLastActivityAt(
  worktree: Pick<
    Worktree,
    "lastChangeAt" | "createdAt" | "recentCommits" | "agentSessions"
  >,
): number {
  const committed = Date.parse(worktree.recentCommits[0]?.date ?? "");
  return Math.max(
    worktree.lastChangeAt ?? 0,
    worktree.createdAt ?? 0,
    Number.isNaN(committed) ? 0 : committed,
    ...(worktree.agentSessions ?? []).map((s) => s.at),
  );
}

export function isManagedWorktree(
  worktree: Pick<Worktree, "isPrimary" | "isExternal">,
): boolean {
  return !worktree.isPrimary && !worktree.isExternal;
}

export function baseRefOf(
  worktree: Pick<WorktreeIdentity, "base" | "primaryRef">,
): string | undefined {
  return worktree.base?.ref ?? worktree.primaryRef;
}

// Stay toggleable when already on so the user can turn it off if upstream
// disappears.
export function canSetAutoPull(
  worktree: Pick<Worktree, "autoPull" | "hasUpstream" | "detached">,
): boolean {
  return worktree.autoPull || (worktree.hasUpstream && !worktree.detached);
}

export function isAgentWorking(
  worktree: Pick<Worktree, "agentWorking">,
  allowAgentWorking: boolean,
): boolean {
  return allowAgentWorking && worktree.agentWorking === true;
}

// Primary is flagged isExternal but still keeps worktree data.
export function hasWorktreeData(
  worktree: Pick<Worktree, "isPrimary" | "isExternal">,
): boolean {
  return !worktree.isExternal || worktree.isPrimary;
}

// Blocks reserved names ("root", "..") from reaching git worktree add.
export const WorktreeDirNameSchema = Schema.NonEmptyString.check(
  Schema.makeFilter(
    (name: string) => isValidWorktreeDirName(name) || "Not a valid folder name",
  ),
);

export const CreateWorktreePayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  worktreeName: Schema.optional(WorktreeDirNameSchema),
  branchName: Schema.optional(GitRefNameSchema),
  base: Schema.optional(GitRefNameSchema),
  checkout: Schema.optional(Schema.Boolean),
  // false disables copy-on-write cloning.
  cloneFiles: Schema.optional(Schema.Boolean),
});

const CarryOverFailureSchema = Schema.Struct({
  path: Schema.String,
  reason: Schema.String,
  source: Schema.optional(Schema.String),
});

const CarryOverReportSchema = Schema.Struct({
  applied: Schema.Natural,
  failures: Schema.Array(CarryOverFailureSchema),
  includeFailures: Schema.optional(Schema.Array(CarryOverFailureSchema)),
  // copiedInstead is set when a symlink entry was copied because links only
  // target primary.
  sourced: Schema.optional(
    Schema.Array(
      Schema.Struct({
        path: Schema.String,
        source: Schema.String,
        copiedInstead: Schema.optional(Schema.Boolean),
      }),
    ),
  ),
});
export type CarryOverReport = typeof CarryOverReportSchema.Type;

export const CreateWorktreeResultSchema = Schema.Struct({
  worktree: WorktreeSchema,
});
export type CreateWorktreeResult = typeof CreateWorktreeResultSchema.Type;

const MovedSourceSchema = Schema.Struct({
  branch: GitRefNameSchema,
  branchTip: CommitHashSchema,
  captureTree: Schema.optional(CommitHashSchema),
});
export type MovedSource = typeof MovedSourceSchema.Type;

const ExpectedHeadSchema = Schema.Struct({
  branch: GitRefNameSchema,
  tip: CommitHashSchema,
});
export type ExpectedHead = typeof ExpectedHeadSchema.Type;

// expect is a mirror's copy asking for its original to go too.
export const WorktreeRemovedSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  expect: Schema.optional(MovedSourceSchema),
});

export const WorktreeCarryOverCompleteSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  report: CarryOverReportSchema,
  removedCarryOverPaths: Schema.optional(Schema.Array(Schema.String)),
});
export type WorktreeCarryOverComplete =
  typeof WorktreeCarryOverCompleteSchema.Type;

export const RelocateWorktreePayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  destinationPath: Schema.NonEmptyString,
});

export const RelocationPlanPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  layout: WorktreeLayoutSchema,
  customPath: Schema.NullOr(Schema.String),
});

export const RelocationPlanSchema = Schema.Array(
  Schema.Struct({
    worktreeId: Schema.String,
    destination: Schema.String,
    inPlace: Schema.Boolean,
  }),
);
export type RelocationPlan = typeof RelocationPlanSchema.Type;

export const RenameWorktreePayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  name: WorktreeDirNameSchema,
});

// Absent defaults to forced.
export const ConvertExternalPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  force: Schema.optional(Schema.Boolean),
});

export const DeleteWorktreePayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  force: Schema.optional(Schema.Boolean),
  skipCleanup: Schema.optional(Schema.Boolean),
  refuseRunningScripts: Schema.optional(Schema.Boolean),
  // Verified before stopping scripts and again right before deleting files.
  expect: Schema.optional(MovedSourceSchema),
  expectHead: Schema.optional(ExpectedHeadSchema),
  // Refused unless the worktree was created by a mirror.
  mirrorCopy: Schema.optional(Schema.Boolean),
  // Skip cascading the delete to the mirror's other device.
  oneSide: Schema.optional(Schema.Boolean),
});

export const RenameBranchPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  newBranch: GitRefNameSchema,
});

// Omitted fields are unchanged. Empty string clears.
export const DescribeWorktreePayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
});

export const SetShelvedPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  shelved: Schema.Boolean,
});

export const SetAutoPullPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  autoPull: Schema.Boolean,
});

// Null or the primary branch clears the custom base.
export const SetBasePayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  base: Schema.NullOr(GitRefNameSchema),
});

export const AgentSessionPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  harness: Schema.NonEmptyString,
  session: Schema.NonEmptyString,
});

export const CheckoutBranchPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  branch: GitRefNameSchema,
  create: Schema.optional(Schema.Boolean),
});

export const BranchDiffPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  base: Schema.optional(GitRefNameSchema),
});

export const CommitDiffPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  hash: CommitHashSchema,
});

export const ListCommitsPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  skip: Schema.Natural,
  count: Schema.Int.check(
    Schema.isGreaterThan(0),
    Schema.isLessThanOrEqualTo(200),
  ),
  query: Schema.optional(Schema.Trim.check(Schema.isMinLength(1))),
  from: Schema.optional(CommitHashSchema),
});

export const BranchHistorySchema = Schema.Struct({
  commits: Schema.Array(CommitSummarySchema),
  more: Schema.Boolean,
  base: Schema.NullOr(
    Schema.Struct({ ref: Schema.String, hash: CommitHashSchema }),
  ),
  upstream: Schema.NullOr(Schema.String),
  unpushed: Schema.Array(CommitHashSchema),
  incoming: Schema.Array(CommitSummarySchema),
  incomingMore: Schema.Boolean,
  upstreamFork: Schema.NullOr(CommitHashSchema),
  merges: Schema.Array(
    Schema.Struct({ hash: CommitHashSchema, firstParent: CommitHashSchema }),
  ),
});
export type BranchHistory = typeof BranchHistorySchema.Type;

export const CleanupErrorSchema = Schema.Struct({
  phase: Schema.Literals(["teardown", "portPoolRelease"]),
  exitCode: Schema.NullOr(Schema.Finite),
  runId: Schema.NonEmptyString,
});
export type CleanupError = typeof CleanupErrorSchema.Type;

export const DeleteWorktreeResultSchema = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct({
    ok: Schema.Literal(false),
    cleanupError: CleanupErrorSchema,
  }),
]);
export type DeleteWorktreeResult = typeof DeleteWorktreeResultSchema.Type;

export const DeleteStackPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  force: Schema.optional(Schema.Boolean),
  skipCleanup: Schema.optional(Schema.Boolean),
});

export const DeleteStackResultSchema = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    removed: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    removed: Schema.Array(Schema.String),
    cleanupError: CleanupErrorSchema,
  }),
]);
export type DeleteStackResult = typeof DeleteStackResultSchema.Type;
