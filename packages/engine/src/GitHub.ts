import {
  mergeSettingsOf,
  type MergeSettings,
} from "@shigomori/contracts/mergeMethods";
import {
  type GithubRepo,
  githubRepoOf,
} from "@shigomori/contracts/predicates/remoteUrl";
import {
  isBranchsOwn,
  type MergeMethod,
  type RepoMergeConfig,
} from "@shigomori/contracts/schemas/pullRequest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { elapsedMillis } from "./elapsed.ts";
import { envVar } from "./environment.ts";
import { byFamily } from "./platform.ts";
import { ghHostFor, ghKnownHosts } from "./ghHost.ts";
import * as Git from "./Git.ts";
import * as GoJson from "./goJson.ts";
import {
  DETAIL_FIELDS,
  detailRowsOf,
  lookupArgs,
  ownByBranch,
  ownOf,
  type PullRequestCard,
  type PullRequestRow,
  type PullRequestSummary,
  rollupChecks,
  rowOf,
  rowsOf,
  SUMMARY_FIELDS,
  summaryOf,
} from "./github/rows.ts";
import {
  MERGE_PROGRESS_QUERY,
  type MergeProgress,
  parseMergeProgress,
} from "./mergeProgress.ts";
import * as Paths from "./Paths.ts";
import * as Processes from "./processes.ts";

export class GitHubCliError extends Schema.TaggedError<GitHubCliError>()(
  "GitHubCliError",
  {
    reason: Schema.Literals([
      "missing",
      "unauthenticated",
      "no-github-remote",
      "failed",
      "timeout",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return reasonOf(this);
  }
}

export type {
  PullRequestCard,
  PullRequestRow,
  PullRequestSummary,
} from "./github/rows.ts";

export type OwningPullRequest = {
  readonly number: number;
  readonly url: string;
  readonly title: string;
  readonly body: string;
  // Always false, kept for the --json output shape.
  readonly isCrossRepository: boolean;
};

export class GitHubOutputError extends Schema.TaggedError<GitHubOutputError>()(
  "GitHubOutputError",
  { command: Schema.String },
) {
  override get message(): string {
    return `unexpected gh ${this.command} output`;
  }
}

const isOutputError = Schema.is(GitHubOutputError);

// Bottom first. A merged PR is "closed".
export type GitHubStack = ReadonlyArray<{
  readonly number: number;
  readonly state: string;
}>;

export type AsyncMergeOutcome = "merged" | "enqueued";

export class StackMergeFailed extends Schema.TaggedError<StackMergeFailed>()(
  "StackMergeFailed",
  {
    number: Schema.Int,
    reason: Schema.Literals(["timeout", "refused"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.reason === "timeout"
      ? `GitHub is still merging the stack. Check PR #${this.number}`
      : `GitHub didn't merge the stack: ${this.detail}`;
  }
}

export type Lookup<A> = {
  readonly found: A | null;
  readonly unavailable?: string;
};

export type OwningLookup = Lookup<OwningPullRequest> & {
  // Set when a failure could have missed an open PR, unset when
  // unauthenticated.
  readonly uncertain?: true;
};

type RunOptions = { readonly timeout?: Duration.Input | undefined };

type DecodeRows = (
  stdout: string,
) => Option.Option<ReadonlyArray<PullRequestRow>>;

type RowsOptions = RunOptions & { readonly decode?: DecodeRows };

type ListPage = {
  readonly state: "all" | "open" | "closed";
  readonly limit: number;
};

export class GitHub extends Context.Service<
  GitHub,
  {
    readonly run: (
      cwd: string,
      args: ReadonlyArray<string>,
      options?: RunOptions,
    ) => Effect.Effect<string, GitHubCliError>;
    readonly runOn: (
      host: string | null,
      args: ReadonlyArray<string>,
      options?: RunOptions,
    ) => Effect.Effect<string, GitHubCliError>;
    // First remote on a known host, unlike hostOf which resolves a fork's
    // parent.
    readonly repoOf: (cwd: string) => Effect.Effect<GithubRepo | null>;
    readonly knownHosts: Effect.Effect<
      ReadonlySet<string>,
      PlatformError.PlatformError
    >;
    readonly cardFor: (
      repo: string,
      branch: string,
    ) => Effect.Effect<Lookup<PullRequestCard>>;
    readonly owningPullRequest: (
      repo: string,
      branch: string,
    ) => Effect.Effect<OwningLookup>;
    readonly detailFor: (
      repo: string,
      branch: string,
      options?: RunOptions,
    ) => Effect.Effect<
      Option.Option<PullRequestRow>,
      GitHubCliError | GitHubOutputError
    >;
    readonly find: (
      repo: string,
      branch: string,
      extraFields?: ReadonlyArray<string>,
    ) => Effect.Effect<
      Option.Option<PullRequestSummary>,
      GitHubCliError | GitHubOutputError
    >;
    readonly findByNumber: (
      repo: string,
      number: number,
      extraFields?: ReadonlyArray<string>,
    ) => Effect.Effect<
      Option.Option<PullRequestSummary>,
      GitHubCliError | GitHubOutputError
    >;
    readonly list: (
      repo: string,
    ) => Effect.Effect<
      ReadonlyArray<PullRequestSummary>,
      GitHubCliError | GitHubOutputError
    >;
    readonly ownPullRequests: (
      repo: string,
      pages: ReadonlyArray<ListPage>,
      options?: RunOptions,
    ) => Effect.Effect<
      ReadonlyMap<string, PullRequestSummary>,
      GitHubCliError | GitHubOutputError
    >;
    readonly checkedOutPullRequest: (
      repo: string,
      branch: string,
    ) => Effect.Effect<number | null>;
    readonly mergedHeads: (
      repo: string,
      branch: string,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly number: number; readonly head: string }>,
      GitHubCliError | GitHubOutputError
    >;
    readonly headOf: (
      repo: string,
      number: number,
    ) => Effect.Effect<string, GitHubCliError | GitHubOutputError>;
    readonly mergeSettings: (repo: string) => Effect.Effect<MergeSettings>;
    readonly repoMergeConfig: (
      repo: string,
      options?: { readonly timeout?: Duration.Input | undefined },
    ) => Effect.Effect<RepoMergeConfig, GitHubCliError | GitHubOutputError>;
    readonly mergeProgress: (
      repo: string,
      number: number,
    ) => Effect.Effect<MergeProgress, GitHubCliError | GitHubOutputError>;
    readonly mergeStateStatus: (
      repo: string,
      number: number,
    ) => Effect.Effect<string, GitHubCliError>;
    readonly stackFor: (
      repo: string,
      number: number,
    ) => Effect.Effect<
      Option.Option<GitHubStack>,
      GitHubCliError | GitHubOutputError
    >;
    readonly stacks: (
      repo: string,
    ) => Effect.Effect<
      ReadonlyMap<number, number>,
      GitHubCliError | GitHubOutputError
    >;
    readonly mergeStackAsync: (
      repo: string,
      number: number,
      method: MergeMethod,
    ) => Effect.Effect<
      AsyncMergeOutcome,
      GitHubCliError | GitHubOutputError | StackMergeFailed
    >;
  }
>()("sm/engine/GitHub") {}

// Short enough that a wedged gh cannot stall status cards or describe.
const PROBE_TIMEOUT = Duration.seconds(6);

// Prevents hung auth or SSO prompts from blocking merges indefinitely.
const DEFAULT_TIMEOUT = Duration.minutes(2);

// Fits paginated stack responses and large PR diffs.
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

// Single line so logs stay on one line.
const REPO_MERGE_QUERY =
  "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) " +
  "{ mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed } }";

const ASYNC_MERGE_POLL = Duration.seconds(2);
const ASYNC_MERGE_TIMEOUT_MS = 3 * 60 * 1000;

// Check no-github-remote before unauthenticated because its stderr also
// mentions gh auth login.
const reasonOfStderr = (stderr: string): GitHubCliError["reason"] =>
  stderr.includes("none of the git remotes")
    ? "no-github-remote"
    : stderr.includes("gh auth login") || stderr.includes("GH_TOKEN")
      ? "unauthenticated"
      : "failed";

const truncateRunes = (text: string, max: number): string => {
  const chars = [...text];
  return max < 2 || chars.length <= max
    ? text
    : `${chars.slice(0, max - 1).join("")}…`;
};

export const stderrOf = (error: GitHubCliError): string =>
  Processes.isCommandError(error.cause) ? Processes.stderrOf(error.cause) : "";

export const stdoutOf = (error: GitHubCliError): string =>
  Processes.isCommandError(error.cause) ? Processes.stdoutOf(error.cause) : "";

const wordsOf = (error: GitHubCliError): string => {
  const cause = error.cause;
  if (!Processes.isCommandError(cause)) return "";
  if (cause.exitCode !== null) {
    return Processes.stderrOf(cause) || `exit status ${cause.exitCode}`;
  }
  return cause.cause instanceof Error ? cause.cause.message : "";
};

const reasonOf = (error: GitHubCliError): string => {
  switch (error.reason) {
    case "missing":
      return "gh isn't installed";
    case "unauthenticated":
      return "gh isn't authenticated";
    case "no-github-remote":
      return "no GitHub remote";
    case "timeout":
      return "gh timed out";
    case "failed": {
      const first = wordsOf(error)
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line !== "");
      return first === undefined ? "gh failed" : truncateRunes(first, 60);
    }
  }
};

export const commandMessageOf = (error: GitHubCliError): string => {
  switch (error.reason) {
    case "missing":
      return "GitHub CLI isn't installed";
    case "timeout":
      return "gh timed out";
    default:
      return wordsOf(error) || "gh failed";
  }
};

const pullRequestOfMergeRef = (ref: string): number | null => {
  const match = /^refs\/pull\/(\d+)\/head$/.exec(ref.trim());
  return match ? Number(match[1]) : null;
};

const RepositoryAnswer = Schema.fromJsonString(
  Schema.Struct({
    data: GoJson.struct(
      Schema.Struct({
        repository: Schema.NullOr(
          Schema.Struct({
            mergeCommitAllowed: GoJson.flag,
            squashMergeAllowed: GoJson.flag,
            rebaseMergeAllowed: GoJson.flag,
            autoMergeAllowed: GoJson.flag,
          }),
        ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
      }),
    ),
  }),
);
const repositoryOf = (stdout: string) =>
  Option.flatMap(Schema.decodeOption(RepositoryAnswer)(stdout), ({ data }) =>
    Option.fromNullishOr(data.repository),
  );

const MergeStateAnswer = Schema.fromJsonString(
  Schema.Struct({ mergeStateStatus: GoJson.text }),
);

const StackAnswer = Schema.Struct({
  number: GoJson.count,
  pull_requests: GoJson.list(
    Schema.Struct({ number: GoJson.count, state: GoJson.text }),
  ),
});
const StacksAnswer = Schema.fromJsonString(Schema.Array(StackAnswer));
const StackPagesAnswer = Schema.fromJsonString(
  Schema.Array(Schema.Array(StackAnswer)),
);

const hasNoStacksApi = (error: GitHubCliError) =>
  stderrOf(error).includes("HTTP 404");

const AsyncTicket = Schema.fromJsonString(
  Schema.Struct({
    status: GoJson.text,
    details: GoJson.struct(
      Schema.Struct({ message: GoJson.text, uuid: GoJson.text }),
    ),
  }),
);

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const git = yield* Git.Git;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* Paths.Paths;

  // Matches gh's hosts.yml precedence, where XDG_CONFIG_HOME is ignored on
  // Windows unless set.
  const knownHosts = Effect.gen(function* () {
    const dir = yield* envVar("GH_CONFIG_DIR");
    const xdg = yield* envVar("XDG_CONFIG_HOME");
    const file = path.join(
      dir !== ""
        ? dir
        : byFamily({ posix: false, windows: xdg === "" })
          ? path.join(paths.appData, "GitHub CLI")
          : path.join(paths.configHome, "gh"),
      "hosts.yml",
    );
    return ghKnownHosts(
      yield* fs
        .readFileString(file)
        .pipe(
          Effect.catchReason("PlatformError", "NotFound", () =>
            Effect.succeed(""),
          ),
        ),
    );
  });

  const remotesAndHosts = (cwd: string) =>
    Effect.all(
      [
        git.listRemoteEntries(cwd),
        knownHosts.pipe(Effect.orElseSucceed(() => new Set(["github.com"]))),
      ],
      { concurrency: 2 },
    );

  // Pin GH_HOST so gh api does not default to github.com on GHES repos.
  const hostOf = Effect.fn("GitHub.hostOf")(function* (cwd: string) {
    const [remotes, known] = yield* remotesAndHosts(cwd);
    return ghHostFor(remotes, known);
  });

  const repoOf = Effect.fn("GitHub.repoOf")(function* (cwd: string) {
    const [remotes, known] = yield* remotesAndHosts(cwd);
    for (const { url } of remotes) {
      const repo = githubRepoOf(url);
      if (repo && known.has(repo.host)) return repo;
    }
    return null;
  });

  const gh = (
    cwd: string | undefined,
    host: string | null,
    args: ReadonlyArray<string>,
    options: RunOptions,
  ) =>
    Processes.exec("gh", args, {
      cwd,
      timeout: options.timeout ?? DEFAULT_TIMEOUT,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      ...(host === null ? {} : { env: { GH_HOST: host }, extendEnv: true }),
    }).pipe(
      Effect.map(({ stdout }) => stdout),
      Effect.mapError(
        (cause) =>
          new GitHubCliError({
            reason:
              cause.reason === "not-found"
                ? "missing"
                : cause.reason === "timed-out"
                  ? "timeout"
                  : reasonOfStderr(Processes.stderrOf(cause)),
            cause,
          }),
      ),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );

  const run = Effect.fn("GitHub.run")(function* (
    cwd: string,
    args: ReadonlyArray<string>,
    options: RunOptions = {},
  ) {
    return yield* gh(cwd, yield* hostOf(cwd), args, options);
  });

  const runOn = Effect.fn("GitHub.runOn")(
    (
      host: string | null,
      args: ReadonlyArray<string>,
      options: RunOptions = {},
    ) => gh(undefined, host, args, options),
  );

  const rowsFor = (
    repo: string,
    args: ReadonlyArray<string>,
    { decode = rowsOf, ...runOptions }: RowsOptions = {},
  ) =>
    run(repo, args, runOptions).pipe(
      Effect.flatMap((stdout) =>
        Option.match(decode(stdout), {
          onNone: () =>
            Effect.fail(new GitHubOutputError({ command: "pr list" })),
          onSome: Effect.succeed,
        }),
      ),
    );

  const checkedOutPullRequest = Effect.fn("GitHub.checkedOutPullRequest")(
    (repo: string, branch: string) =>
      git.run(repo, ["config", "--get", `branch.${branch}.merge`]).pipe(
        Effect.map(pullRequestOfMergeRef),
        Effect.orElseSucceed(() => null),
      ),
  );

  const checkedOutPullRequests = Effect.fn("GitHub.checkedOutPullRequests")(
    function* (repo: string) {
      const numbers = new Map<string, number>();
      const refs = yield* Effect.result(
        git.run(repo, [
          "config",
          "--get-regexp",
          String.raw`^branch\..*\.merge$`,
        ]),
      );
      if (Result.isFailure(refs)) return numbers;
      for (const line of refs.success.split("\n")) {
        const [key = "", ref = ""] = line.split(" ");
        const branch = /^branch\.(.+)\.merge$/.exec(key)?.[1];
        const number = pullRequestOfMergeRef(ref);
        if (branch && number !== null) numbers.set(branch, number);
      }
      return numbers;
    },
  );

  const ownRow = (
    repo: string,
    branch: string,
    fields: ReadonlyArray<string>,
    options?: RowsOptions,
  ) =>
    Effect.all(
      [
        rowsFor(repo, lookupArgs(branch, "all", fields), options),
        checkedOutPullRequests(repo),
      ],
      { concurrency: 2 },
    ).pipe(Effect.map(([rows, checkedOut]) => ownOf(rows, branch, checkedOut)));

  const cardFor = Effect.fn("GitHub.cardFor")(function* (
    repo: string,
    branch: string,
  ) {
    const own = yield* Effect.result(
      ownRow(
        repo,
        branch,
        [SUMMARY_FIELDS, "autoMergeRequest", "statusCheckRollup"],
        { timeout: PROBE_TIMEOUT },
      ),
    );
    if (Result.isFailure(own)) {
      return {
        found: null,
        unavailable: isOutputError(own.failure)
          ? "unexpected gh output"
          : reasonOf(own.failure),
      };
    }
    if (Option.isNone(own.success)) return { found: null };
    const row = own.success.value;
    const checks = rollupChecks(row.statusCheckRollup);
    return {
      found: { ...summaryOf(row), ...(checks.total > 0 ? { checks } : {}) },
    };
  });

  const owningPullRequest = Effect.fn("GitHub.owningPullRequest")(function* (
    repo: string,
    branch: string,
  ): Effect.fn.Return<OwningLookup> {
    const rows = yield* Effect.result(
      rowsFor(
        repo,
        lookupArgs(branch, "open", ["number,url,title,body,isCrossRepository"]),
        { timeout: PROBE_TIMEOUT },
      ),
    );
    if (Result.isFailure(rows)) {
      const failure = rows.failure;
      if (isOutputError(failure)) {
        return {
          found: null,
          unavailable: "gh's answer didn't parse",
          uncertain: true,
        };
      }
      if (failure.reason === "missing" || failure.reason === "no-github-remote")
        return { found: null };
      return {
        found: null,
        unavailable: reasonOf(failure),
        ...(failure.reason === "unauthenticated" ? {} : { uncertain: true }),
      };
    }
    const own = rows.success.find((row) => !row.isCrossRepository);
    return {
      found:
        own === undefined
          ? null
          : {
              number: own.number,
              url: own.url,
              title: own.title,
              body: own.body,
              isCrossRepository: false,
            },
    };
  });

  const detailFor = Effect.fn("GitHub.detailFor")(
    (repo: string, branch: string, options?: RunOptions) =>
      ownRow(repo, branch, DETAIL_FIELDS, { ...options, decode: detailRowsOf }),
  );

  const find = Effect.fn("GitHub.find")(function* (
    repo: string,
    branch: string,
    extraFields: ReadonlyArray<string> = [],
  ) {
    const own = yield* ownRow(repo, branch, [SUMMARY_FIELDS, ...extraFields]);
    return Option.map(own, summaryOf);
  });

  const findByNumber = Effect.fn("GitHub.findByNumber")(function* (
    repo: string,
    number: number,
    extraFields: ReadonlyArray<string> = [],
  ) {
    const answered = yield* run(repo, [
      "pr",
      "view",
      String(number),
      "--json",
      [SUMMARY_FIELDS, ...extraFields].join(","),
    ]).pipe(Effect.result);
    if (Result.isFailure(answered)) {
      const said = stderrOf(answered.failure);
      if (
        said.includes("Could not resolve") ||
        said.includes("no pull requests found")
      ) {
        return Option.none<PullRequestSummary>();
      }
      return yield* answered.failure;
    }
    const row = rowOf(answered.success);
    if (Option.isSome(row)) return Option.some(summaryOf(row.value));
    return yield* new GitHubOutputError({ command: "pr view" });
  });

  const page = (
    repo: string,
    { state, limit }: ListPage,
    options?: RunOptions,
  ) =>
    rowsFor(
      repo,
      [
        "pr",
        "list",
        "--state",
        state,
        "--limit",
        String(limit),
        "--json",
        SUMMARY_FIELDS,
      ],
      options,
    );

  const list = Effect.fn("GitHub.list")(function* (repo: string) {
    const rows = yield* page(repo, { state: "all", limit: 200 });
    return rows.map(summaryOf);
  });

  const ownPullRequests = Effect.fn("GitHub.ownPullRequests")(function* (
    repo: string,
    pages: ReadonlyArray<ListPage>,
    options?: RunOptions,
  ) {
    const [read, checkedOut] = yield* Effect.all(
      [
        Effect.forEach(pages, (each) => page(repo, each, options), {
          concurrency: "unbounded",
        }),
        checkedOutPullRequests(repo),
      ],
      { concurrency: 2 },
    );
    // toSorted is stable, so a PR appearing on two pages keeps the earlier
    // page's copy.
    const rows = read.flat().toSorted((a, b) => b.number - a.number);
    return ownByBranch(rows.map(summaryOf), checkedOut);
  });

  const mergedHeads = Effect.fn("GitHub.mergedHeads")(function* (
    repo: string,
    branch: string,
  ) {
    const rows = yield* rowsFor(
      repo,
      lookupArgs(branch, "merged", ["number,isCrossRepository,headRefOid"]),
    );
    const checkedOut = yield* Effect.cached(
      checkedOutPullRequest(repo, branch),
    );
    const heads: Array<{ readonly number: number; readonly head: string }> = [];
    for (const row of rows) {
      if (isBranchsOwn(row, yield* checkedOut)) {
        heads.push({ number: row.number, head: row.headRefOid });
      }
    }
    return heads;
  });

  const headOf = Effect.fn("GitHub.headOf")(function* (
    repo: string,
    number: number,
  ) {
    const row = rowOf(
      yield* run(repo, ["pr", "view", String(number), "--json", "headRefOid"]),
    );
    if (Option.isNone(row) || row.value.headRefOid === "") {
      return yield* new GitHubOutputError({ command: "pr view" });
    }
    return row.value.headRefOid;
  });

  // Uses GraphQL because gh repo view --json omits autoMergeAllowed.
  const repoMergeConfig = Effect.fn("GitHub.repoMergeConfig")(function* (
    repo: string,
    options: { readonly timeout?: Duration.Input | undefined } = {},
  ) {
    const stdout = yield* run(
      repo,
      [
        "api",
        "graphql",
        "-F",
        "owner={owner}",
        "-F",
        "name={repo}",
        "-f",
        `query=${REPO_MERGE_QUERY}`,
      ],
      options,
    );
    const repository = repositoryOf(stdout);
    if (Option.isNone(repository)) {
      return yield* new GitHubOutputError({ command: "api graphql" });
    }
    return {
      merge: repository.value.mergeCommitAllowed,
      squash: repository.value.squashMergeAllowed,
      rebase: repository.value.rebaseMergeAllowed,
      autoMerge: repository.value.autoMergeAllowed,
    } satisfies RepoMergeConfig;
  });

  const mergeSettings = Effect.fn("GitHub.mergeSettings")(function* (
    repo: string,
  ) {
    const config = yield* Effect.option(repoMergeConfig(repo));
    return mergeSettingsOf(Option.getOrNull(config));
  });

  const mergeProgress = Effect.fn("GitHub.mergeProgress")(function* (
    repo: string,
    number: number,
  ) {
    const stdout = yield* run(repo, [
      "api",
      "graphql",
      "-F",
      `number=${number}`,
      "-F",
      "owner={owner}",
      "-F",
      "name={repo}",
      "-f",
      `query=${MERGE_PROGRESS_QUERY}`,
    ]);
    const progress = parseMergeProgress(stdout);
    if (progress === undefined) {
      return yield* new GitHubOutputError({ command: "api graphql" });
    }
    return progress;
  });

  const mergeStateStatus = Effect.fn("GitHub.mergeStateStatus")(function* (
    repo: string,
    number: number,
  ) {
    const stdout = yield* run(repo, [
      "pr",
      "view",
      String(number),
      "--json",
      "mergeStateStatus",
    ]);
    return Option.match(Schema.decodeOption(MergeStateAnswer)(stdout), {
      onNone: () => "",
      onSome: (answer) => answer.mergeStateStatus,
    });
  });

  const stackFor = Effect.fn("GitHub.stackFor")(function* (
    repo: string,
    number: number,
  ) {
    const answered = yield* run(repo, [
      "api",
      `repos/{owner}/{repo}/stacks?pull_request=${number}`,
    ]).pipe(Effect.result);
    if (Result.isFailure(answered)) {
      if (hasNoStacksApi(answered.failure)) return Option.none<GitHubStack>();
      return yield* answered.failure;
    }
    const stacks = Schema.decodeOption(StacksAnswer)(answered.success);
    if (Option.isNone(stacks)) {
      return yield* new GitHubOutputError({ command: "api stacks" });
    }
    for (const { pull_requests: entries } of stacks.value) {
      if (entries.some((entry) => entry.number === number)) {
        return Option.some<GitHubStack>(entries);
      }
    }
    return Option.none<GitHubStack>();
  });

  const stacks = Effect.fn("GitHub.stacks")(function* (repo: string) {
    const stackOf = new Map<number, number>();
    const answered = yield* run(repo, [
      "api",
      "--paginate",
      "--slurp",
      "repos/{owner}/{repo}/stacks?per_page=100",
    ]).pipe(Effect.result);
    if (Result.isFailure(answered)) {
      if (hasNoStacksApi(answered.failure)) return stackOf;
      return yield* answered.failure;
    }
    const pages = Schema.decodeOption(StackPagesAnswer)(answered.success);
    if (Option.isNone(pages)) {
      return yield* new GitHubOutputError({ command: "api stacks" });
    }
    for (const stack of pages.value.flat()) {
      for (const pr of stack.pull_requests)
        stackOf.set(pr.number, stack.number);
    }
    return stackOf;
  });

  const mergeStackAsync = Effect.fn("GitHub.mergeStackAsync")(function* (
    repo: string,
    number: number,
    method: MergeMethod,
  ) {
    const read = (stdout: string) =>
      Option.match(Schema.decodeOption(AsyncTicket)(stdout), {
        onNone: () =>
          Effect.fail(new GitHubOutputError({ command: "merge-async" })),
        onSome: Effect.succeed,
      });
    let ticket = yield* read(
      yield* run(repo, [
        "api",
        "-X",
        "PUT",
        `repos/{owner}/{repo}/pulls/${number}/merge-async`,
        "-f",
        `merge_method=${method}`,
      ]),
    );
    // Ignore transient poll errors within the budget and fall back to
    // mergeProgress on timeout.
    const deadline = (yield* elapsedMillis) + ASYNC_MERGE_TIMEOUT_MS;
    while (ticket.status === "pending") {
      if ((yield* elapsedMillis) > deadline) {
        const settled = yield* mergeProgress(repo, number).pipe(Effect.option);
        if (Option.isSome(settled) && settled.value.state === "MERGED") {
          return "merged" as const;
        }
        if (Option.isSome(settled) && settled.value.isInMergeQueue) {
          return "enqueued" as const;
        }
        return yield* new StackMergeFailed({
          number,
          reason: "timeout",
          detail: "",
        });
      }
      yield* Effect.sleep(ASYNC_MERGE_POLL);
      const polled = yield* run(repo, [
        "api",
        `repos/{owner}/{repo}/pulls/${number}/merge-async/${ticket.details.uuid}`,
      ]).pipe(Effect.flatMap(read), Effect.option);
      if (Option.isSome(polled)) ticket = polled.value;
    }
    if (ticket.status === "merged") return "merged" as const;
    if (ticket.status === "enqueued") return "enqueued" as const;
    return yield* new StackMergeFailed({
      number,
      reason: "refused",
      detail: ticket.details.message,
    });
  });

  return GitHub.of({
    run,
    runOn,
    repoOf,
    knownHosts,
    cardFor,
    owningPullRequest,
    detailFor,
    find,
    findByNumber,
    list,
    ownPullRequests,
    checkedOutPullRequest,
    mergedHeads,
    headOf,
    mergeSettings,
    repoMergeConfig,
    mergeProgress,
    mergeStateStatus,
    stackFor,
    stacks,
    mergeStackAsync,
  });
});

export const layer = Layer.effect(GitHub, make);
