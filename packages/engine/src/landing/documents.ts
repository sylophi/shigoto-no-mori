import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  clauseOf,
  errorDocument,
  messageOf,
  sentences,
} from "../errorDocument.ts";
import * as Git from "../Git.ts";
import * as GitHub from "../GitHub.ts";
import type { MergeMethod } from "@shigomori/contracts/schemas/pullRequest";
import type { PullRequestSummary } from "../GitHub.ts";
import * as Worktrees from "../Worktrees.ts";

// done's checkout failed after it freed the branch, then the branch delete
// failed too.
export class DoneUnfinished extends Schema.TaggedError<DoneUnfinished>()(
  "DoneUnfinished",
  { branch: Schema.String, checkout: Schema.Defect(), delete: Schema.Defect() },
) {
  override get message(): string {
    return sentences(
      messageOf(this.checkout),
      `The branch ${this.branch} couldn't be deleted either: ${messageOf(this.delete)}`,
    );
  }
}

// `numbers` and `names` are the PRs, branches and paths the message names, in
// order.
export class LandingRefused extends Schema.TaggedError<LandingRefused>()(
  "LandingRefused",
  {
    reason: Schema.Literals([
      "no-branch",
      "no-pull-request",
      "not-open",
      "no-such-number",
      "fork",
      "stacked",
      "stack-still-open",
      "no-methods",
      "method-not-allowed",
      "stack-closed",
      "stack-draft",
      "stack-all-merged",
      "stack-above",
      "stack-step",
      "no-primary",
      "not-merged",
      "unpushed",
      "head-unread",
      "not-on-branch",
      "vanished",
      "guard",
    ]),
    verb: Schema.Literals(["land", "merge", "done", "pr", "rm"]),
    numbers: Schema.Array(Schema.Int),
    names: Schema.Array(Schema.String),
    binary: Schema.String,
  },
) {
  get documentCode(): string | undefined {
    if (this.reason === "fork") return "fork-pull-request";
    if (this.reason === "unpushed") return "unpushed-commits";
    return undefined;
  }

  get flagHint(): string | undefined {
    switch (this.reason) {
      case "not-merged":
        return "Pass --force to discard it.";
      case "unpushed":
        return this.verb === "rm"
          ? "Pass --force to discard them, or --keep-branch to keep the branch."
          : "Pass --force to discard them.";
      case "head-unread":
        return "Pass --force to discard what it lacks.";
      case "guard":
        // The worktree's own refusal's.
        return this.names[3] || undefined;
      default:
        return undefined;
    }
  }

  override get message(): string {
    const [n0 = 0, n1 = 0] = this.numbers;
    const [a = "", b = "", c = ""] = this.names;
    const bin = this.binary;
    switch (this.reason) {
      case "no-branch":
        return this.verb === "land"
          ? "No branch checked out to land"
          : this.verb === "merge"
            ? "No branch checked out to merge"
            : this.verb === "done"
              ? "No branch checked out to clean up"
              : this.verb === "pr"
                ? "No branch checked out to look up"
                : "No branch checked out";
      case "no-pull-request":
        return this.verb === "land"
          ? `No pull request found for branch ${a}. Push the branch and open a PR first`
          : this.verb === "rm"
            ? `No pull request found for branch ${a}, so no stack to clean up`
            : `No pull request found for branch ${a}`;
      case "not-open":
        return this.verb === "land"
          ? `PR #${n0} for ${a} is ${b}, not open. Reopen it, or clean up with \`${bin} rm ${c}\``
          : a === ""
            ? `PR #${n0} is ${b}, not open`
            : `PR #${n0} for ${a} is ${b}, not open`;
      case "no-such-number":
        return `No pull request #${n0}`;
      case "fork":
        return `PR #${n0} is from a fork, and its branch here wasn't checked out from it. Merge it on GitHub instead.`;
      case "stacked":
        return `PR #${n0} (${a}) is stacked on open PR #${n1} (${b}). \`${bin} land --stack\` lands both. to merge it into ${b} alone, \`${bin} merge\` then \`${bin} rm ${c}\``;
      case "stack-still-open":
        return `PR #${n0} for ${a} is still open. \`${bin} land --stack\` lands it`;
      case "no-methods":
        return "The repo's settings allow no merge method";
      case "method-not-allowed":
        return `The repo's settings don't allow ${a} merges (allowed: ${b})`;
      case "stack-closed":
        return `PR #${n0} (${a}) under the stack is closed without merging. Reopen or rebase past it first`;
      case "stack-draft":
        return `PR #${n0} (${a}) in the stack is a draft. Mark it ready first`;
      case "stack-all-merged":
        return "Every PR in the stack is already merged";
      case "stack-above":
        return `PR #${n0} sits above open pull requests in its GitHub stack. Merge the stack instead (\`${bin} merge --stack\` or \`${bin} land --stack\`)`;
      case "stack-step":
        // `a` lists what landed before the step that failed, and `b` is
        // what failed it.
        return a === ""
          ? `PR #${n0}: ${b}`
          : `merged ${a}, then PR #${n0} failed: ${b}`;
      case "no-primary":
        return `No local branches found in ${a}`;
      case "not-merged":
        return `Branch ${a} isn't merged into ${b} (no merge found, no merged PR). Merge it first.`;
      case "unpushed": {
        // `n0` commits on branch `a` that PR #`n1`'s head lacks, `b`
        // naming them.
        const commits = n0 === 1 ? "a commit" : `${n0} commits`;
        return this.verb === "done"
          ? `Branch ${a} has ${commits} its merged PR #${n1} never had, which deleting it would lose: ${b}. Push them to a new PR first.`
          : this.verb === "rm"
            ? `Branch ${a} has ${commits} its merged PR #${n1} never had, which removing it would delete: ${b}. Push them to a new PR first.`
            : `Branch ${a} has ${commits} PR #${n1} doesn't have, which landing would delete: ${b}. Push them to the PR first.`;
      }
      case "head-unread":
        return `Couldn't read PR #${n0}'s head (${b}) to check that ${a} has no commits it lacks. Fetch it first.`;
      case "not-on-branch":
        return `${a} is on ${b}, not ${c}`;
      case "vanished":
        return "worktree disappeared after switching branches";
      case "guard":
        // A worktree a stack land would remove refused the removal.
        return `worktree ${a} (${b}): ${c}`;
    }
  }
}

export class MergeUnverified extends Schema.TaggedError<MergeUnverified>()(
  "MergeUnverified",
  { branch: Schema.String, cause: Schema.Defect() },
) {
  get flagHint(): string {
    return "Pass --force to discard the branch.";
  }

  override get message(): string {
    return `Couldn't ask GitHub whether ${this.branch} was merged. Try again once gh can reach it. gh said: ${messageOf(this.cause)}`;
  }
}

export class MergeNeedsAttention extends Schema.TaggedError<MergeNeedsAttention>()(
  "MergeNeedsAttention",
  {
    number: Schema.Int,
    problem: Schema.String,
    url: Schema.String,
    command: Schema.String,
  },
) {
  get documentCode(): string {
    return "needs-attention";
  }

  override get message(): string {
    return `PR #${this.number} needs attention: ${this.problem} (${this.url}). Run \`${this.command}\` again once it's dealt with`;
  }
}

export class MergeLostTrack extends Schema.TaggedError<MergeLostTrack>()(
  "MergeLostTrack",
  {
    number: Schema.Int,
    command: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Lost track of PR #${this.number}: ${clauseOf(this.cause)}. Run \`${this.command}\` again to keep waiting`;
  }
}

// "queued" and "auto-merge" leave the PR open, and merge and land wait on them.
type Outcome = "merged" | "queued" | "auto-merge";

export type MergeOutcome = {
  readonly method: MergeMethod;
  readonly outcome: Outcome;
  readonly alreadyArmed?: boolean;
};

export type Merged =
  | {
      readonly kind: "stack";
      readonly method: MergeMethod;
      readonly outcome: "merged" | "queued";
    }
  | (MergeOutcome & { readonly kind: "number"; readonly number: number })
  | {
      readonly kind: "branch";
      readonly pr: PullRequestSummary;
      readonly branch: string;
      readonly method: MergeMethod;
      readonly outcome: "merged";
    };

export const MergePollInterval = Context.Reference<Duration.Duration>(
  "sm/engine/Landing/MergePollInterval",
  { defaultValue: () => Duration.seconds(10) },
);

// Failures in a row. An occasional one (a network blip) is waited out.
export const MERGE_READ_ATTEMPTS = 5;

// Polls in a row (about five minutes) a PR may sit BLOCKED with nothing visible
// to wait on, such as a check that never reports, before it counts as stuck.
export const MERGE_STALL_POLLS = 30;

export type CatchUp = {
  readonly caughtUp?: {
    readonly ref: string;
    readonly name: string;
    readonly path: string;
    readonly isPrimary: boolean;
  };
  readonly catchUpSkipped?: string;
};

export type Done = CatchUp & {
  readonly worktree: Worktrees.WorktreeRow;
  readonly deletedBranch: string | undefined;
};

export type Reporter = Worktrees.Reporter & {
  readonly merged?: (
    pr: PullRequestSummary,
    method: MergeMethod,
  ) => Effect.Effect<void>;
  readonly outcome?: (
    pr: PullRequestSummary,
    outcome: MergeOutcome,
  ) => Effect.Effect<void>;
  readonly pending?: (
    pr: PullRequestSummary,
    outcome: MergeOutcome,
  ) => Effect.Effect<void>;
  readonly waiting?: (line: string) => Effect.Effect<void>;
  readonly note?: (line: string) => Effect.Effect<void>;
  readonly landing?: (
    pr: PullRequestSummary,
    method: MergeMethod | undefined,
  ) => Effect.Effect<void>;
  readonly caughtUp?: (catchUp: CatchUp) => Effect.Effect<void>;
  readonly removedOther?: (removed: Worktrees.Removed) => Effect.Effect<void>;
};

export type MergeError =
  | LandingRefused
  | GitHub.GitHubCliError
  | GitHub.GitHubOutputError
  | GitHub.StackMergeFailed
  | MergeNeedsAttention
  | MergeLostTrack;
export type DoneError =
  | LandingRefused
  | DoneUnfinished
  | MergeUnverified
  | Git.GitError
  | Git.BranchNotMergedError;
export type RemoveStackError =
  | DoneError
  | GitHub.GitHubCliError
  | GitHub.GitHubOutputError
  | Worktrees.WorktreeRefused
  | Worktrees.DirtyWorktree;
export type LandError =
  | RemoveStackError
  | GitHub.StackMergeFailed
  | MergeNeedsAttention
  | MergeLostTrack;

export type RemoveOptions = {
  readonly force: boolean;
  readonly keepBranch: boolean;
  readonly skipCleanup: boolean;
};

export type BranchPullRequest = {
  readonly pr: PullRequestSummary;
  readonly branch: string;
};

type RemoveError = Effect.Error<
  ReturnType<Worktrees.Worktrees["Service"]["remove"]>
>;

export type StackCleanup = {
  readonly landed: ReadonlyArray<PullRequestSummary>;
  readonly removed: ReadonlyArray<Worktrees.Removed>;
};

export type Cleanup =
  | {
      readonly kind: "done";
      readonly stack: StackCleanup | undefined;
      readonly done: Done;
    }
  | {
      readonly kind: "removed";
      readonly stack: StackCleanup | undefined;
      readonly catchUp: CatchUp;
      readonly removed: Worktrees.Removed;
    }
  | {
      readonly kind: "failed";
      readonly stack: StackCleanup | undefined;
      // None when a stack layer's removal failed first.
      readonly catchUp: CatchUp | undefined;
      readonly error: RemoveError;
    };

export type Landed = {
  readonly pr: PullRequestSummary;
  readonly branch: string;
} & (
  | { readonly kind: "queued"; readonly method: MergeMethod }
  | {
      readonly kind: "cleaned";
      readonly method: MergeMethod | undefined;
      readonly cleanup: Cleanup;
    }
);

export const MERGE_FIELDS = ["mergeStateStatus", "autoMergeRequest"];

export const SETTLE_TIMEOUT_MS = 20 * 1000;

// The rows are a snapshot, so a loop in stale ones must end.
export const MAX_STACK_DEPTH = 64;

// The newest PR wins a reused head branch, and a fork's PR never does.
// The trunk is never a member.
export function stackBelow(
  prs: ReadonlyArray<PullRequestSummary>,
  number: number,
  trunk: string,
): PullRequestSummary[] | undefined {
  const byHead = new Map<string, PullRequestSummary>();
  let own: PullRequestSummary | undefined;
  for (const pr of prs) {
    if (!byHead.has(pr.headRefName) && pr.isCrossRepository !== true) {
      byHead.set(pr.headRefName, pr);
    }
    if (pr.number === number && own === undefined) own = pr;
  }
  if (own === undefined) return undefined;
  const chain = [own];
  const visited = new Set([own.headRefName]);
  let cursor = own;
  while (chain.length < MAX_STACK_DEPTH) {
    const parent = byHead.get(cursor.baseRefName);
    if (
      parent === undefined ||
      cursor.baseRefName === trunk ||
      visited.has(parent.headRefName)
    ) {
      break;
    }
    visited.add(parent.headRefName);
    chain.push(parent);
    cursor = parent;
  }
  return chain.toReversed();
}

export const pullRequestDocument = ({ pr, branch }: BranchPullRequest) => ({
  ok: true,
  number: pr.number,
  title: pr.title,
  state: pr.state,
  isDraft: pr.isDraft,
  branch,
  url: pr.url,
});

export const mergedEvent = (pr: PullRequestSummary, method: MergeMethod) => ({
  event: "merged",
  number: pr.number,
  branch: pr.headRefName,
  method,
});

// No method means the PR was merged before the command ran.
const mergeResultFields = (
  pr: PullRequestSummary,
  branch: string,
  method: MergeMethod | undefined,
) => ({
  number: pr.number,
  title: pr.title,
  branch,
  url: pr.url,
  ...(method === undefined ? { alreadyMerged: true } : { method }),
});

const outcomeFields = (o: MergeOutcome) => ({
  outcome: o.outcome,
  queued: o.outcome === "queued",
});

const pullRequestMerged = (
  pr: PullRequestSummary,
  branch: string,
  o: MergeOutcome,
) => ({
  ...mergeResultFields(pr, branch, o.method),
  ok: true,
  ...outcomeFields(o),
});

export const mergeDocument = (merged: Merged) => {
  switch (merged.kind) {
    case "stack":
      return merged.outcome === "queued"
        ? { ok: true, method: merged.method, outcome: merged.outcome }
        : { ok: true, method: merged.method };
    case "number":
      return {
        ok: true,
        number: merged.number,
        method: merged.method,
        ...outcomeFields(merged),
      };
    case "branch":
      return pullRequestMerged(merged.pr, merged.branch, merged);
  }
};

const catchUpFields = ({ catchUpSkipped, caughtUp }: CatchUp) => ({
  ...(catchUpSkipped === undefined ? {} : { catchUpSkipped }),
  ...(caughtUp === undefined ? {} : { caughtUp }),
});

const doneFields = (done: Done, extra: object) => ({
  ok: true,
  worktree: done.worktree,
  deletedBranch: done.deletedBranch ?? null,
  ...extra,
  ...catchUpFields(done),
});

export const doneDocument = (done: Done) => doneFields(done, {});

// A failed removal's document keeps `merged`, since one without it would read
// as nothing changed.
const cleanupDocument = (cleanup: Cleanup, merged: object) => {
  const extra = {
    ...merged,
    ...(cleanup.stack === undefined
      ? {}
      : {
          stack: {
            landed: cleanup.stack.landed.map((layer) => ({
              number: layer.number,
              title: layer.title,
              branch: layer.headRefName,
              url: layer.url,
            })),
            removed: cleanup.stack.removed,
          },
        }),
  };
  switch (cleanup.kind) {
    case "done":
      return doneFields(cleanup.done, extra);
    case "removed":
      return {
        ok: true,
        removed: cleanup.removed,
        ...extra,
        ...catchUpFields(cleanup.catchUp),
      };
    case "failed":
      return {
        ...extra,
        ...(cleanup.catchUp === undefined
          ? {}
          : catchUpFields(cleanup.catchUp)),
        ok: false,
        ...errorDocument(cleanup.error),
        ...(cleanup.error instanceof Worktrees.CleanupFailed
          ? { cleanupError: Worktrees.cleanupErrorOf(cleanup.error) }
          : {}),
      };
  }
};

export const landDocument = (landed: Landed) =>
  landed.kind === "queued"
    ? pullRequestMerged(landed.pr, landed.branch, {
        method: landed.method,
        outcome: "queued",
      })
    : cleanupDocument(landed.cleanup, {
        merged: mergeResultFields(landed.pr, landed.branch, landed.method),
      });

export const removeStackDocument = (cleanup: Cleanup) =>
  cleanupDocument(cleanup, {});
