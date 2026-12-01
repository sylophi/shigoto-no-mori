import { isValidWorktreeDirName } from "@shigomori/contracts/predicates/worktreeDirName";
import type {
  CarryOverReport,
  CommitSummary,
  Worktree,
  WorktreeIdentity as WorktreeIdentityRow,
} from "@shigomori/contracts/schemas";
import {
  UNKNOWN_BRANCH,
  type ProjectRow,
} from "@shigomori/contracts/schemas/project";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { type AgentSession, anyWorking } from "../agentSessions.ts";
import type { Source } from "../CarryOver.ts";
import type { CloneFailed, CloneReport } from "../CloneCheckout.ts";
import * as Git from "../Git.ts";
import { byHostKind } from "../platform.ts";
import * as GitHub from "../GitHub.ts";
import type { WorktreeEntry } from "../gitParse.ts";
import * as Lifecycle from "../Lifecycle.ts";
import { type PortInfo } from "../ports.ts";
import * as Registry from "../Registry.ts";
import type { RegisteredProject } from "../Registry.ts";
import type * as WorktreeData from "../WorktreeData.ts";
import { errorMessageOf } from "@shigomori/contracts/errors";

export type WorktreeIdentity = {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  readonly branch: string;
  readonly path: string;
  readonly isPrimary: boolean;
  readonly isExternal: boolean;
  readonly detached: boolean;
  readonly locked: boolean;
};

export type Located = {
  readonly project: RegisteredProject;
  readonly worktree: WorktreeIdentity;
};

export type WorktreeRow = Omit<Worktree, "agentWorking" | "agentSessions"> & {
  readonly agentWorking: boolean;
  readonly agentSessions: ReadonlyArray<AgentSession>;
  readonly projectName: string;
};

export type IdentityRow = Omit<WorktreeIdentityRow, "agentWorking"> & {
  readonly agentWorking: boolean;
};

type Sync = { readonly ahead: number; readonly behind: number };

export type StatusCard = {
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly name: string;
  readonly branch: string;
  readonly path: string;
  readonly isPrimary: boolean;
  readonly isExternal: boolean;
  readonly detached: boolean;
  readonly shelved: boolean;
  readonly title?: string;
  readonly description?: string;
  readonly git: {
    readonly upstream: Sync | null;
    readonly base: (Sync & { readonly ref: string }) | null;
    readonly staged: number;
    readonly unstaged: number;
    readonly untracked: number;
    readonly conflicted: number;
    readonly changedCount: number | null;
    readonly stashCount: number;
    readonly lastCommit: CommitSummary | null;
  };
  readonly ports: ReadonlyArray<PortInfo>;
  readonly portPool: {
    readonly enabled: boolean;
    readonly installed: boolean;
    readonly configured: boolean;
  };
  readonly scripts: { readonly setup?: string; readonly teardown?: string };
  readonly pr: GitHub.PullRequestCard | null;
  readonly prUnavailable?: string;
  readonly prSkipped?: true;
  readonly autoPull: boolean;
  readonly agentWorking: boolean;
  readonly primaryBranch?: string;
};

export type DescriptionView = {
  readonly title: string;
  readonly description: string;
  readonly pullRequest: GitHub.OwningPullRequest | null;
  readonly pullRequestUnavailable?: string;
};

export type DescribedOwn = {
  readonly described: WorktreeData.Description;
  readonly pullRequest: null;
  readonly pullRequestUnavailable?: string;
};

export type Described =
  | DescribedOwn
  | {
      readonly described: null;
      readonly pullRequest: GitHub.OwningPullRequest;
    };

export type Listing<A> = {
  readonly rows: ReadonlyArray<A>;
  readonly skipped: ReadonlyArray<{
    readonly project: RegisteredProject;
    readonly error: Git.GitError;
  }>;
};

export type Here = {
  readonly cwd: string;
  readonly projects: ReadonlyArray<Registry.ListedProject>;
  readonly current: Located | undefined;
  readonly unregisteredRepo: string | undefined;
};

export type Target = {
  readonly ref?: string | undefined;
  readonly project?: string | undefined;
  readonly worktreeId?: string | undefined;
  readonly projectId?: string | undefined;
};

export type Removed = {
  readonly id: string;
  readonly name: string;
  readonly branch: string;
  readonly path: string;
  readonly projectName: string;
};

export type PrimaryTarget = {
  readonly remotes: ReadonlyArray<string>;
  readonly primaryRef: string;
  // Full ref name to disambiguate when a tag shares the short name.
  readonly primaryFullRef: string;
  readonly remote: string;
  readonly primaryBranch: string;
};

export type WorktreeEvent =
  | Lifecycle.LifecycleEvent
  | { readonly event: "carryOver"; readonly report: CarryOverReport }
  | { readonly event: "cloned"; readonly cloned: Cloned }
  | { readonly event: "created"; readonly worktree: WorktreeRow };

export type Reporter = {
  readonly report: (event: WorktreeEvent) => Effect.Effect<void>;
  readonly color: boolean;
};

export type Cloned = {
  readonly from: Source;
  readonly outcome: Result.Result<CloneReport, CloneFailed>;
};

export type Created = {
  readonly worktree: WorktreeRow;
  readonly failures: ReadonlyArray<Lifecycle.ScriptFailure>;
};

export type Relocated = {
  readonly project: ProjectRow;
  readonly stayed: ReadonlyArray<{
    readonly worktree: WorktreeIdentity;
    readonly destination: string;
    readonly error: WorktreeRefused | Git.GitError;
  }>;
};

export const projectsHint = (names: ReadonlyArray<string>) =>
  names.length === 0
    ? "No projects are registered yet. Add the repo in the Shigoto no Mori app first."
    : `Registered projects: ${names.join(", ")}.`;

export class TargetError extends Schema.TaggedError<TargetError>()(
  "TargetError",
  {
    reason: Schema.Literals([
      "not-in-project",
      "unregistered-project",
      "unknown-project",
      "ambiguous-project",
      "no-project-at",
      "no-primary",
      "not-a-worktree",
      "name-in-project",
      "unregistered-worktree",
      "not-in-worktree",
      "keyword-needs-project",
      "no-such-worktree",
      "ambiguous-worktree",
    ]),
    ref: Schema.String,
    matches: Schema.Array(Schema.String),
    projects: Schema.Array(Schema.String),
    binary: Schema.String,
  },
) {
  get usage(): boolean {
    return !["no-primary", "not-a-worktree", "no-such-worktree"].includes(
      this.reason,
    );
  }

  override get message(): string {
    const hint = projectsHint(this.projects);
    const quoted = JSON.stringify(this.ref);
    switch (this.reason) {
      case "not-in-project":
        return `Not inside a registered project. Pass -p <project>. ${hint}`;
      case "unregistered-project":
        return `This repo (${this.ref}) isn't registered as a project. Add it ${byHostKind({ app: "in the app", headless: "with `projects add`" })}, or target a project with -p. ${hint}`;
      case "unknown-project":
        return `Unknown project ${quoted}. ${hint}`;
      case "ambiguous-project":
        return `${this.matches.length} projects are named ${quoted}. Name the one you mean by its path: ${this.matches.join(", ")}.`;
      case "no-project-at":
        return `No registered project at ${this.ref}. ${hint}`;
      case "no-primary":
        return `${this.ref} has no primary checkout (a bare repository's checkouts are all linked worktrees). Name one of them instead (see \`${this.binary} list -p ${this.ref}\`).`;
      case "not-a-worktree":
        return `${this.ref} isn't a worktree of any registered project.`;
      case "name-in-project":
        return `Pass a worktree name to target in ${this.ref} (see \`${this.binary} list -p ${this.ref}\`).`;
      case "unregistered-worktree":
        return `This repo (${this.ref}) isn't registered as a project, so there is no worktree to target here. Pass a worktree name (see \`${this.binary} list\`).`;
      case "not-in-worktree":
        return `Not inside a worktree. Pass a worktree name (see \`${this.binary} list\`).`;
      case "keyword-needs-project":
        return `${quoted} needs a project when outside one. Use <project>/${this.ref} or -p <project>.`;
      case "no-such-worktree":
        return `No worktree named ${quoted}${this.matches.length === 1 ? ` in project ${this.matches[0]}` : ""}.`;
      case "ambiguous-worktree":
        return `${quoted} is ambiguous (${this.matches.join(", ")}). Qualify it as <project>/<name>.`;
    }
  }
}

export class MarkRefused extends Schema.TaggedError<MarkRefused>()(
  "MarkRefused",
  { reason: Schema.Literals(["primary", "external"]) },
) {
  override get message(): string {
    return this.reason === "primary"
      ? "The primary checkout can't be shelved"
      : "External worktrees can't be shelved";
  }
}

// GitHub's limits for PR title and body.
export const MAX_TITLE = 256;
export const MAX_DESCRIPTION = 65536;

export class DescribeRefused extends Schema.TaggedError<DescribeRefused>()(
  "DescribeRefused",
  {
    reason: Schema.Literals([
      "external",
      "title-control",
      "title-length",
      "description-length",
    ]),
    binary: Schema.String,
  },
) {
  get usage(): boolean {
    return this.reason !== "external";
  }

  override get message(): string {
    switch (this.reason) {
      case "external":
        return `External worktrees have no data file to hold a title. Adopt it first (${this.binary} adopt).`;
      case "title-control":
        return "A title is one line of text, without tabs or other control characters.";
      case "title-length":
        return `A title is at most ${MAX_TITLE} characters.`;
      case "description-length":
        return `A description is at most ${MAX_DESCRIPTION} characters.`;
    }
  }
}

export class PullRequestHoldsDescription extends Schema.TaggedError<PullRequestHoldsDescription>()(
  "PullRequestHoldsDescription",
  { number: Schema.Int },
) {
  override get message(): string {
    return `PR #${this.number} is open, and its title and body stand for the worktree's now, so nothing was changed.`;
  }
}

export class PullRequestNeedsTitle extends Schema.TaggedError<PullRequestNeedsTitle>()(
  "PullRequestNeedsTitle",
  { number: Schema.Int },
) {
  get usage(): boolean {
    return true;
  }

  override get message(): string {
    return `PR #${this.number} needs a title.`;
  }
}

export class PullRequestUnchecked extends Schema.TaggedError<PullRequestUnchecked>()(
  "PullRequestUnchecked",
  { reason: Schema.String },
) {
  override get message(): string {
    return `Couldn't check for a pull request (${this.reason}), so nothing was changed.`;
  }
}

export class RelocateRefused extends Schema.TaggedError<RelocateRefused>()(
  "RelocateRefused",
  {
    reason: Schema.Literals(["not-a-repo", "still-there", "terrier-lists-new"]),
    path: Schema.String,
    name: Schema.String,
    binary: Schema.String,
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-a-repo":
        return `${this.path} is not a git repository`;
      case "still-there":
        return `${this.path} is still there. Relocate is for a repo that was moved or renamed by hand.`;
      case "terrier-lists-new":
        return `${this.path} is already a project, via terrier. Unregister ${this.name} instead (\`${this.binary} projects unregister ${this.name}\`).`;
    }
  }
}

export class DirtyWorktree extends Schema.TaggedError<DirtyWorktree>()(
  "DirtyWorktree",
  {
    reason: Schema.Literals(["uncommitted", "unreadable", "half-removed"]),
    count: Schema.Int,
    verb: Schema.String,
    destroys: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  get documentCode(): string {
    return this.reason === "uncommitted"
      ? "uncommitted-changes"
      : "status-unreadable";
  }

  get flagHint(): string {
    return this.reason === "half-removed"
      ? "Pass --force to finish removing it."
      : `Pass --force to ${this.verb} anyway.`;
  }

  override get message(): string {
    if (this.reason === "half-removed") return "Worktree is half removed.";
    if (this.reason === "unreadable") {
      const said = errorMessageOf(this.cause);
      return `Couldn't check for uncommitted changes (${said}). Fix the worktree first.`;
    }
    return this.destroys === ""
      ? `Worktree has ${this.count} uncommitted change(s).`
      : `Worktree has ${this.count} uncommitted change(s) that ${this.destroys} would destroy. Commit them first.`;
  }
}

export class WorktreeRefused extends Schema.TaggedError<WorktreeRefused>()(
  "WorktreeRefused",
  {
    reason: Schema.Literals([
      "reserved-name",
      "invalid-name",
      "name-taken",
      "destination-taken",
      "checkout-needs-base",
      "vanished",
      "remove-primary",
      "changed-during-cleanup",
      "changed-since-move",
      "changed-since-stop",
      "uncommitted-at-remove",
      "mirror-not-stopped",
      "invalid-branch",
      "invalid-base",
      "move-primary",
      "rename-primary",
      "move-destination-exists",
      "move-not-listed",
      "move-copy-failed",
      "move-in-progress",
      "adopt-primary",
      "adopt-managed",
      "adopt-locked",
      "adopt-moved",
    ]),
    subject: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  get flagHint(): string | undefined {
    switch (this.reason) {
      case "changed-during-cleanup":
        return "Pass --force --skip-cleanup to remove it without running the scripts again.";
      case "uncommitted-at-remove":
        return "Pass --force to remove anyway.";
      default:
        return undefined;
    }
  }

  get usage(): boolean {
    return [
      "reserved-name",
      "invalid-name",
      "invalid-branch",
      "invalid-base",
    ].includes(this.reason);
  }

  override get message(): string {
    const quoted = JSON.stringify(this.subject);
    switch (this.reason) {
      case "reserved-name":
        return `${quoted} is reserved. It addresses the project's primary checkout.`;
      case "invalid-name":
        return `${quoted} is not a valid worktree folder name.`;
      case "name-taken":
        return `A worktree folder named "${this.subject}" already exists in this project.`;
      case "destination-taken":
        return `Destination already exists: ${this.subject} (another project with the same folder name may own it)`;
      case "checkout-needs-base":
        return "Checkout mode requires a base ref";
      case "vanished":
        return "worktree disappeared after creation";
      case "remove-primary":
        return "Cannot delete the project's primary worktree";
      case "changed-during-cleanup":
        return `Changes appeared in ${this.subject} while its cleanup scripts ran, so it was kept. Remove them first.`;
      case "changed-since-move":
        return `${this.subject} changed after it was moved to another device (its branch moved, or its uncommitted work isn't what moved), so it was kept.`;
      case "changed-since-stop":
        return `${this.subject} changed after the mirror's stop found it in step (its branch or its commit moved), so it was kept.`;
      case "uncommitted-at-remove":
        return `Worktree ${this.subject} has uncommitted changes.`;
      case "mirror-not-stopped": {
        const said = errorMessageOf(this.cause);
        return `Couldn't stop the mirror of ${this.subject}, so it was kept: ${said}`;
      }
      case "invalid-branch":
        return `Invalid --branch: ${quoted} is not a valid git ref name.`;
      case "invalid-base":
        return `Invalid --base: ${quoted} is not a valid git ref name.`;
      case "move-primary":
        return "The primary checkout can't be moved";
      case "rename-primary":
        return "The primary checkout keeps its folder's name";
      case "move-destination-exists":
        return `Destination already exists: ${this.subject}`;
      case "move-not-listed":
        return `git doesn't list a worktree at ${this.subject} after the move`;
      case "move-copy-failed": {
        const said = errorMessageOf(this.cause);
        return `Couldn't copy the worktree to ${this.subject}: ${said}`;
      }
      case "move-in-progress":
        return `${this.subject} is already being moved. Wait for it, or run \`doctor --fix\` if that move's process is gone.`;
      case "adopt-primary":
        return "The primary checkout can't be converted";
      case "adopt-managed":
        return "Worktree is already shigomori-managed";
      case "adopt-moved":
        return `${this.subject} moved on to another commit, or couldn't be read, while it was being adopted. Both checkouts are kept, so remove the one you don't need.`;
      case "adopt-locked":
        return `${this.subject} is locked. Unlock it (git worktree unlock) to adopt it.`;
    }
  }
}

export class CaptureNotCarried extends Schema.TaggedError<CaptureNotCarried>()(
  "CaptureNotCarried",
  {
    from: Schema.String,
    to: Schema.String,
    reason: Schema.Literals(["occupied", "changed", "failed"]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "occupied":
        return "A worktree's uncommitted changes didn't follow it to its new place, where other uncommitted changes are kept from before, so both are kept";
      case "changed":
        return "A worktree's uncommitted changes were captured again while it moved, and are kept where they were";
      case "failed":
        return "A worktree's uncommitted changes didn't follow it to its new place. They are kept, and the next try carries them";
    }
  }
}

export class CleanupFailed extends Schema.TaggedError<CleanupFailed>()(
  "CleanupFailed",
  {
    phase: Schema.Literals(["portPoolRelease", "teardown"]),
    exitCode: Schema.NullOr(Schema.Int),
    runId: Schema.String,
  },
) {
  get flagHint(): string {
    return "Pass --skip-cleanup to remove it without the scripts.";
  }

  override get message(): string {
    return `${this.phase} ${this.exitCode === null ? "failed to run" : `exited with code ${this.exitCode}`}, so the worktree was not removed`;
  }
}

export const cleanupErrorOf = (error: CleanupFailed) => ({
  phase: error.phase,
  exitCode: error.exitCode,
  runId: error.runId,
});

export class OrphanedWorktree extends Schema.TaggedError<OrphanedWorktree>()(
  "OrphanedWorktree",
  { path: Schema.String, git: Schema.String, wipe: Schema.String },
) {
  override get message(): string {
    return `git no longer tracks ${this.path} as a worktree but couldn't finish deleting it (git: ${this.git}. wipe: ${this.wipe}). Delete the directory by hand.`;
  }
}

export const deriveBranch = (entry: WorktreeEntry): string => {
  if (entry.branch !== "") return entry.branch.replace(/^refs\/heads\//, "");
  if (entry.detached) {
    return entry.head.length >= 7 ? entry.head.slice(0, 7) : "detached";
  }
  return UNKNOWN_BRANCH;
};

// Bare repos have no primary checkout because crowning a linked worktree would
// make it unremovable.
export const primaryCheckoutPath = (
  entries: ReadonlyArray<WorktreeEntry>,
  projectPath: string,
): string | undefined => {
  if (entries.some((entry) => entry.bare)) return undefined;
  return (
    entries.find((entry) => entry.path === projectPath)?.path ??
    entries[0]?.path
  );
};

// Use the parent folder when the leaf just repeats the repo name (Codex
// layout).
export const externalWorktreeName = (
  path: Path.Path,
  worktreePath: string,
  projectPath: string,
) => {
  const leaf = path.basename(worktreePath);
  if (leaf.toLowerCase() !== path.basename(projectPath, ".git").toLowerCase()) {
    return leaf;
  }
  const parent = path.basename(path.dirname(worktreePath));
  return isValidWorktreeDirName(parent) ? parent : leaf;
};

// Matches Go's unicode.IsSpace. JS trim differs on U+0085 and U+FEFF.
const GO_SPACE_START =
  /^[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;
export const GO_SPACE_END =
  /[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/;
export const trimGoSpace = (text: string) =>
  text.replace(GO_SPACE_START, "").replace(GO_SPACE_END, "");

// Omits empty values to match Go's omitempty wire format.
export const nonEmpty = <K extends string, V extends string | number>(
  key: K,
  value: V,
) =>
  (value === "" || value === 0 ? {} : { [key]: value }) as {
    readonly [P in K]?: V;
  };

export const NO_CHANGES = {
  staged: 0,
  unstaged: 0,
  untracked: 0,
  conflicted: 0,
};

export const isPrimaryKeyword = (name: string) =>
  ["root", "primary"].includes(name.toLowerCase());

export const looksLikePath = (ref: string) =>
  ref.includes("/") || ref.includes("\\") || ref === "." || ref === "..";

export const primaryFirst = <A extends { readonly isPrimary: boolean }>(
  items: ReadonlyArray<A>,
): A[] => [
  ...items.filter((item) => item.isPrimary),
  ...items.filter((item) => !item.isPrimary),
];

export const RECENT_COMMITS = 4;

// Each row spawns several git processes, so cap concurrency across projects.
export const ROW_SLOTS = 6;

export const isShelfable = (worktree: WorktreeIdentity) =>
  !worktree.isPrimary && !worktree.isExternal;
export const isShelved = (
  worktree: WorktreeIdentity,
  shelved: ReadonlySet<string>,
) => isShelfable(worktree) && shelved.has(worktree.id);
export const sessionsOf = (
  worktree: WorktreeIdentity,
  marked: { readonly agentSessions: Registry.BoundSessions },
): ReadonlyArray<AgentSession> =>
  isShelfable(worktree) ? (marked.agentSessions.get(worktree.id) ?? []) : [];
export const isAgentWorking = (
  worktree: WorktreeIdentity,
  marked: { readonly agentSessions: Registry.BoundSessions },
) => anyWorking(sessionsOf(worktree, marked));

export const across = <A>(
  projects: ReadonlyArray<RegisteredProject>,
  rows: (
    project: RegisteredProject,
  ) => Effect.Effect<ReadonlyArray<A>, Git.GitError>,
) =>
  Effect.forEach(projects, (project) => Effect.result(rows(project)), {
    concurrency: "unbounded",
  }).pipe(
    Effect.map((results) => ({
      rows: results.flatMap((result) =>
        Result.isSuccess(result) ? result.success : [],
      ),
      skipped: results.flatMap((result, index) =>
        Result.isFailure(result)
          ? [
              {
                project: projects[index] as RegisteredProject,
                error: result.failure,
              },
            ]
          : [],
      ),
    })),
  );

// Lowercased to avoid collisions on case-insensitive filesystems.
export const namesUsed = (found: ReadonlyArray<WorktreeIdentity>) =>
  new Set(found.map((worktree) => worktree.name.toLowerCase()));
