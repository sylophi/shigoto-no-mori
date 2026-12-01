import { basename } from "node:path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  CommitHashSchema,
  type MergeMethod,
  type Project,
  PullRequestSchema,
} from "@shigomori/contracts/schemas";
import * as Git from "@shigomori/engine/Git";
import * as GitHub from "@shigomori/engine/GitHub";
import * as Landing from "@shigomori/engine/Landing";
import { asCall, changing } from "../Engine";
import { findProject } from "../projects";
import { GH_TIMEOUT_MS, GithubCli } from "./GithubCli";
import * as PullRequestMaps from "./PullRequestMaps";
import { remoteNameForUrl } from "./remote";

export class GhActionError extends Schema.TaggedError<GhActionError>()(
  "GhActionError",
  { reason: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.reason;
  }
}

export function trimGhError(raw: string): string {
  const trimmed = raw.trim();
  const lines = trimmed.split(/\r?\n/).filter((l) => l.length > 0);
  const last = lines[lines.length - 1] ?? trimmed;
  return last.replace(/^gh:\s*/i, "");
}

export const ghReady = Effect.gen(function* () {
  if ((yield* (yield* GithubCli).unavailableReason) !== null) {
    return yield* new GhActionError({ reason: "GitHub CLI isn't ready" });
  }
});

// fallback covers a gh that failed without a word.
export const runGh = Effect.fnUntraced(function* (
  args: string[],
  opts: {
    cwd?: string;
    fallback: string;
    timeout?: number;
  },
) {
  yield* ghReady;
  const github = yield* GitHub.GitHub;
  const options = { timeout: opts.timeout ?? GH_TIMEOUT_MS };
  let run: Effect.Effect<string, GitHub.GitHubCliError>;
  if (opts.cwd === undefined) run = github.runOn(null, args, options);
  else run = github.run(opts.cwd, args, options);
  return yield* run.pipe(
    Effect.catchTags({
      GitHubCliError: (cause) =>
        Effect.fail(
          new GhActionError({
            // gh vanished between the cached readiness probe and this spawn.
            reason:
              cause.reason === "missing"
                ? "GitHub CLI isn't installed"
                : cause.reason === "timeout"
                  ? "GitHub CLI timed out"
                  : trimGhError(GitHub.stderrOf(cause)) || opts.fallback,
            cause,
          }),
        ),
    }),
  );
});

// The error's reason keeps only the last line of gh's stderr.
export function ghStream(
  err: GhActionError,
  stream: "stdout" | "stderr",
): string {
  if (!(err.cause instanceof GitHub.GitHubCliError)) return "";
  return stream === "stdout"
    ? GitHub.stdoutOf(err.cause)
    : GitHub.stderrOf(err.cause);
}

// git's diff from the PR's two commits when they are here or can be fetched,
// since only git's patch names blob ids in full for reading media sides back.
// gh pr diff abbreviates them and is the fallback.
export const getPullRequestDiff = Effect.fn("GithubActions.diff")(
  function* (opts: { cwd: string; number: number }) {
    const { cwd, number } = opts;
    const raw = yield* runGh(
      ["pr", "view", String(number), "--json", "url,baseRefOid,headRefOid"],
      { cwd, fallback: "gh pr view failed" },
    );
    const pr = yield* decodeGhPrCommits(raw);
    if (yield* fetchPullRequestCommits(cwd, pr)) {
      // A shallow clone can hold both commits and no merge base.
      const local = yield* (yield* Git.Git)
        .mergeBaseDiff({ repo: cwd, base: pr.baseRefOid, head: pr.headRefOid })
        .pipe(Effect.option);
      if (Option.isSome(local)) return local.value;
    }
    // PR diffs can run into megabytes.
    return yield* runGh(["pr", "diff", String(number)], {
      cwd,
      fallback: "gh pr diff failed",
      timeout: 120_000,
    }).pipe(
      Effect.catchIf(isDiffTooLarge, () =>
        Effect.fail(
          new GhActionError({
            reason:
              "This pull request is too large for GitHub to diff, and its " +
              "commits couldn't be fetched and diffed here.",
          }),
        ),
      ),
    );
  },
);

// GitHub answers a diff past 300 files or 20,000 lines with HTTP 406 and
// too_large. The code is matched since a proxy can answer 406 too, and read
// from the whole stderr since runGh keeps only its last line.
function isDiffTooLarge(err: GhActionError): boolean {
  return /\btoo_large\b/.test(ghStream(err, "stderr"));
}

const decodeGhPrCommits = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      url: PullRequestSchema.fields.url,
      baseRefOid: CommitHashSchema,
      headRefOid: CommitHashSchema,
    }),
  ),
);

// Fetched by hash into the object store and no ref, so nothing needs cleaning
// up, and a fork's PR head is reachable there too.
const fetchPullRequestCommits = Effect.fnUntraced(function* (
  cwd: string,
  pr: { url: string; baseRefOid: string; headRefOid: string },
) {
  const git = yield* Git.Git;
  const oids = [pr.baseRefOid, pr.headRefOid];
  const present = yield* Effect.forEach(
    oids,
    (oid) => git.hasCommit(cwd, oid),
    { concurrency: "unbounded" },
  );
  const missing = oids.filter((_, i) => !present[i]);
  if (missing.length === 0) return true;
  const remote = yield* remoteNameForUrl(cwd, pr.url);
  if (!remote) return false;
  // A stalled fetch gives way to gh, which has its own deadline.
  return yield* git
    .run(
      cwd,
      [
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-write-fetch-head",
        remote,
        ...missing,
      ],
      { deadline: "1 minute" },
    )
    .pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
});

export const setPullRequestDraft = Effect.fn("GithubActions.setDraft")(
  function* (opts: {
    project: PullRequestMaps.ProjectRef;
    number: number;
    draft: boolean;
  }) {
    const { project, number, draft } = opts;
    const args = ["pr", "ready", String(number)];
    if (draft) args.push("--undo");
    yield* runGh(args, { cwd: project.path, fallback: "gh pr ready failed" });
    yield* (yield* PullRequestMaps.PullRequestMaps).moved(project);
  },
);

const quiet: Landing.Reporter = { report: () => Effect.void, color: true };

// An armed or queued PR is still open and the map carries neither flag, so only
// a landed merge moves it.
export const mergePullRequest = Effect.fn("GithubActions.merge")(function* (
  project: Project,
  number: number,
  method: MergeMethod,
  options: { stack?: boolean },
) {
  const { outcome } = yield* asCall(
    changing(
      Effect.gen(function* () {
        const registered = yield* findProject(project.id);
        return yield* (yield* Landing.Landing).merge(
          { project: registered, number },
          { method, stack: options.stack === true },
          quiet,
        );
      }),
      { projectId: project.id },
      "merge",
    ),
  );
  if (outcome === "merged") {
    yield* (yield* PullRequestMaps.PullRequestMaps).moved(project);
  }
  return { outcome };
});

// The slim PullRequest doesn't carry the flag, so the sidebar cache stays.
export const disablePullRequestAutoMerge = Effect.fn(
  "GithubActions.disableAutoMerge",
)(function* (opts: { cwd: string; number: number }) {
  yield* runGh(["pr", "merge", String(opts.number), "--disable-auto"], {
    cwd: opts.cwd,
    fallback: "gh pr merge --disable-auto failed",
  });
});

// Its branch stays, on the remote too.
export const closePullRequest = Effect.fn("GithubActions.close")(function* (
  project: PullRequestMaps.ProjectRef,
  number: number,
  comment: string,
) {
  const args = ["pr", "close", String(number)];
  if (comment.trim() !== "") args.push(`--comment=${comment}`);
  yield* runGh(args, {
    cwd: project.path,
    fallback: "gh pr close failed",
  });
  yield* (yield* PullRequestMaps.PullRequestMaps).moved(project);
});

export const listGithubOwners = Effect.fn("GithubActions.owners")(function* () {
  const stdout = yield* runGh(
    [
      "api",
      "graphql",
      "-f",
      "query=query { viewer { login organizations(first: 100) { nodes { login } } } }",
      "--jq",
      ".data.viewer.login, .data.viewer.organizations.nodes[].login",
    ],
    { fallback: "Couldn't list your GitHub accounts" },
  );
  return stdout.split("\n").filter((line) => line.length > 0);
});

const decodeViewerRepos = Schema.decodeUnknownOption(
  Schema.Struct({
    data: Schema.Struct({
      viewer: Schema.Struct({
        repositories: Schema.Struct({
          nodes: Schema.Array(
            Schema.NullOr(Schema.Struct({ nameWithOwner: Schema.String })),
          ),
        }),
      }),
    }),
  }),
);

// The first hundred. One further back can still be typed in as owner/repo.
export const listGithubRepos = Effect.fn("GithubActions.repos")(function* () {
  const stdout = yield* runGh(
    [
      "api",
      "graphql",
      "-f",
      "query=query { viewer { repositories(first: 100, ownerAffiliations: [OWNER, ORGANIZATION_MEMBER, COLLABORATOR], orderBy: {field: PUSHED_AT, direction: DESC}) { nodes { nameWithOwner } } } }",
    ],
    { fallback: "Couldn't list your GitHub repositories" },
  ).pipe(
    Effect.catchTags({
      GhActionError: (err) => {
        // An organization whose SAML the token isn't authorized for makes gh
        // exit non-zero with the response on stdout. The repositories that did
        // come are still offered.
        const partial = ghStream(err, "stdout");
        return reposOf(partial) === null
          ? Effect.fail(err)
          : Effect.succeed(partial);
      },
    }),
  );
  const repos = reposOf(stdout);
  if (repos === null) {
    return yield* new GhActionError({
      reason: "Couldn't list your GitHub repositories",
    });
  }
  return repos;
});

function reposOf(stdout: string): string[] | null {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return null;
  }
  const parsed = decodeViewerRepos(json);
  if (Option.isNone(parsed)) return null;
  return parsed.value.data.viewer.repositories.nodes.flatMap((node) =>
    node ? [node.nameWithOwner] : [],
  );
}

// GitHub swaps characters a repo name can't hold for dashes on its own.
export const publishRepo = Effect.fn("GithubActions.publish")(function* (opts: {
  project: PullRequestMaps.ProjectRef;
  owner: string | undefined;
  visibility: "private" | "public";
}) {
  const cwd = opts.project.path;
  const name = basename(cwd);
  yield* runGh(
    [
      "repo",
      "create",
      `--${opts.visibility}`,
      "--source",
      cwd,
      "--remote",
      "origin",
      "--push",
      // The name is a folder's, and one can start with a dash.
      "--",
      opts.owner ? `${opts.owner}/${name}` : name,
    ],
    // The push moves the whole history.
    { cwd, fallback: "Couldn't publish to GitHub", timeout: 300_000 },
  ).pipe(
    // A read since the create cached the repo as not on GitHub. A cancelled
    // publish can have made it too.
    Effect.ensuring(
      Effect.gen(function* () {
        yield* (yield* GithubCli).evictRepo(cwd);
        yield* (yield* PullRequestMaps.PullRequestMaps).moved(opts.project);
      }),
    ),
  );
});
