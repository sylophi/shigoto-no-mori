// The resolver stops at a local branch on purpose: worktrees.create takes over
// through the ordinary checkout path, so the engine knows nothing about PRs.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type PullRequestCandidate,
  type PullRequestCandidateList,
  type PullRequestCheckoutRef,
  PullRequestSchema,
} from "@shigomori/contracts/schemas";
import { forkBranchCandidates } from "@shigomori/contracts/git/branches";
import { clauseOf } from "@shigomori/engine/errorDocument";
import * as Git from "@shigomori/engine/Git";
import * as GitHub from "@shigomori/engine/GitHub";
import { trimGhError } from "./actions";
import { gh, GithubCli } from "./GithubCli";
import { remoteNameForUrl } from "./remote";

class PullRequestCheckoutError extends Schema.TaggedError<PullRequestCheckoutError>()(
  "PullRequestCheckoutError",
  { reason: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.reason;
  }
}

const refused = (reason: string, cause?: unknown) =>
  new PullRequestCheckoutError({ reason, cause });

const git = (cwd: string, args: string[]) =>
  Effect.flatMap(Git.Git, (service) => service.run(cwd, args));

// Below the sidebar sweep's limits: this is a list a human scrolls.
const PR_CANDIDATE_LIMIT = 50;

const GhLoginSchema = Schema.optional(
  Schema.NullOr(Schema.Struct({ login: Schema.optional(Schema.String) })),
);

const GhPrCandidateSchema = Schema.Struct({
  number: PullRequestSchema.fields.number,
  url: PullRequestSchema.fields.url,
  title: Schema.String,
  isDraft: Schema.Boolean,
  headRefName: Schema.NonEmptyString,
  updatedAt: Schema.String,
  author: GhLoginSchema,
  isCrossRepository: Schema.Boolean,
  headRepository: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        name: Schema.optional(Schema.String),
        nameWithOwner: Schema.optional(Schema.String),
      }),
    ),
  ),
  headRepositoryOwner: GhLoginSchema,
});
type GhPrCandidate = typeof GhPrCandidateSchema.Type;
const decodeGhPrCandidates = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(GhPrCandidateSchema)),
);

const CANDIDATE_JSON_FIELDS = Object.keys(GhPrCandidateSchema.fields).join(",");

// Open PRs only: a merged or closed head is the check out source mode's job.
export const listPullRequestCandidates = Effect.fn("PullRequests.candidates")(
  function* (cwd: string) {
    const unavailable = yield* (yield* GithubCli).unavailableFor(cwd);
    if (unavailable) {
      return { status: "unavailable", reason: unavailable } as const;
    }
    return yield* gh(cwd, [
      "pr",
      "list",
      "--state",
      "open",
      "--limit",
      String(PR_CANDIDATE_LIMIT),
      "--json",
      CANDIDATE_JSON_FIELDS,
    ]).pipe(
      Effect.flatMap(decodeGhPrCandidates),
      Effect.map((rows): PullRequestCandidateList => ({
        status: "ok",
        pullRequests: rows.map(toCandidate),
      })),
      // The form says so rather than show an empty list that reads as no PRs.
      Effect.orElseSucceed((): PullRequestCandidateList => ({
        status: "unavailable",
        reason: "gh-failed",
      })),
    );
  },
);

function toCandidate(row: GhPrCandidate): PullRequestCandidate {
  const owner = row.headRepositoryOwner?.login;
  const repo = row.headRepository?.name;
  // Older gh versions don't report nameWithOwner.
  const nameWithOwner =
    row.headRepository?.nameWithOwner ??
    (owner && repo ? `${owner}/${repo}` : undefined);
  return {
    number: row.number,
    url: row.url,
    title: row.title,
    isDraft: row.isDraft,
    headRefName: row.headRefName,
    authorLogin: row.author?.login ?? "ghost",
    fromFork: row.isCrossRepository,
    headRepo: row.isCrossRepository ? (nameWithOwner ?? null) : null,
    updatedAt: row.updatedAt,
  };
}

const GhPrHeadSchema = Schema.Struct({
  // The repo gh resolved the number against, which is the one to fetch from.
  url: PullRequestSchema.fields.url,
  headRefName: Schema.NonEmptyString,
  isCrossRepository: Schema.Boolean,
  headRepositoryOwner: GhLoginSchema,
});
type GhPrHead = typeof GhPrHeadSchema.Type;
const decodeGhPrHead = Schema.decodeUnknownOption(
  Schema.fromJsonString(GhPrHeadSchema),
);

// Re-read rather than trust the renderer's number: the picker's list can be
// minutes stale.
const readPullRequestHead = (cwd: string, number: number) =>
  gh(cwd, [
    "pr",
    "view",
    String(number),
    "--json",
    "url,headRefName,isCrossRepository,headRepositoryOwner",
  ]).pipe(
    Effect.catchTags({
      GitHubCliError: (cause) =>
        Effect.fail(
          refused(
            `Couldn't read pull request #${number}: ${trimGhError(GitHub.stderrOf(cause)) || "gh failed"}`,
            cause,
          ),
        ),
    }),
    Effect.flatMap((stdout) =>
      Effect.fromOption(decodeGhPrHead(stdout)).pipe(
        Effect.mapError(() =>
          refused(`Unexpected gh pr view output for #${number}`),
        ),
      ),
    ),
  );

export const resolvePullRequestCheckout = Effect.fn(
  "PullRequests.resolveCheckout",
)(function* (cwd: string, number: number) {
  const unavailable = yield* (yield* GithubCli).unavailableFor(cwd);
  if (unavailable === "no-github-remote") {
    return yield* refused("This project has no GitHub remote to fetch from.");
  }
  if (unavailable) {
    return yield* refused("The GitHub CLI isn't available for this project.");
  }
  const head = yield* readPullRequestHead(cwd, number);
  // Not the first GitHub remote: in a fork checkout gh answered from the
  // parent.
  const remote = yield* remoteNameForUrl(cwd, head.url);
  if (!remote) {
    return yield* refused(
      `No git remote points at the repository holding pull request ` +
        `#${number} (${head.url}). Add one and try again.`,
    );
  }
  return head.isCrossRepository
    ? yield* resolveForkHead(cwd, remote, number, head)
    : yield* resolveSameRepoHead(cwd, remote, head.headRefName);
});

const resolveSameRepoHead = Effect.fnUntraced(function* (
  cwd: string,
  remote: string,
  branch: string,
) {
  // Both fetch forms refresh the tracking ref as a side effect.
  const repo = yield* Git.Git;
  if (yield* repo.localBranchExists(cwd, branch)) {
    // The src:dst refspec is fast-forward-only, so a drifted local branch
    // errors instead of checking out stale code.
    yield* git(cwd, ["fetch", "--quiet", remote, `${branch}:${branch}`]).pipe(
      Effect.mapError((err) =>
        refused(
          `Local branch ${branch} can't be fast-forwarded to the pull ` +
            `request head. Delete or rename it and try again. (${message(err)})`,
          err,
        ),
      ),
    );
  } else {
    yield* git(cwd, ["fetch", "--quiet", remote, branch]);
    // Explicit rather than git worktree add's DWIM, which only fires when
    // exactly one remote has the branch.
    yield* repo.createBranch({
      repo: cwd,
      name: branch,
      base: `${remote}/${branch}`,
    });
  }
  return { branch } satisfies PullRequestCheckoutRef;
});

// GitHub publishes a fork head on the base repo as refs/pull/N/head, as gh pr
// checkout uses.
const resolveForkHead = Effect.fnUntraced(function* (
  cwd: string,
  remote: string,
  number: number,
  head: GhPrHead,
) {
  const pullRef = `refs/pull/${number}/head`;
  const branch = yield* pickForkBranchName(cwd, number, head);
  // Unforced, so a diverged branch fails rather than lose what was on it. git's
  // stderr says why (a force-push, or checked out elsewhere).
  yield* git(cwd, [
    "fetch",
    "--quiet",
    remote,
    `${pullRef}:refs/heads/${branch}`,
  ]).pipe(
    Effect.mapError((err) =>
      refused(
        `Couldn't fetch ${pullRef} onto ${branch}: ${message(err)}. Delete ` +
          `or rename ${branch} and try again.`,
        err,
      ),
    ),
  );
  // As gh pr checkout writes for a fork the user can't push to: git pull re-
  // fetches the PR head, and nothing pushes at a branch that isn't theirs.
  yield* git(cwd, ["config", `branch.${branch}.remote`, remote]);
  yield* git(cwd, ["config", `branch.${branch}.merge`, pullRef]);
  return { branch } satisfies PullRequestCheckoutRef;
});

// Never fetch over a branch the user had. The candidate list is shared with the
// form so both agree on which PRs are checked out.
const pickForkBranchName = Effect.fnUntraced(function* (
  cwd: string,
  number: number,
  head: GhPrHead,
) {
  const candidates = forkBranchCandidates(
    number,
    head.headRefName,
    head.headRepositoryOwner?.login,
  );
  const github = yield* GitHub.GitHub;
  for (const name of candidates) {
    if (!(yield* (yield* Git.Git).localBranchExists(cwd, name))) return name;
    if ((yield* github.checkedOutPullRequest(cwd, name)) === number) {
      return name;
    }
  }
  return yield* refused(
    `Branches ${candidates.join(" and ")} both already exist and neither ` +
      `tracks pull request #${number}. Delete or rename one and try again.`,
  );
});

function message(err: unknown): string {
  return trimGhError(clauseOf(err));
}
