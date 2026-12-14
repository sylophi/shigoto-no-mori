// Every answer is cached: the sidebar, the open worktree and the repo queries
// all ask on every worktree open.
import * as Option from "effect/Option";
import { findExecutable } from "@shigomori/engine/executables";
import type {
  GhUnavailableReason,
  GithubCliReadiness,
  PullRequestOptions,
  RepoMergeConfig,
} from "@shigomori/contracts/schemas";
import { GhUnavailableError } from "@shigomori/contracts/errors";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as EngineConfig from "@shigomori/engine/Config";
import * as GitHub from "@shigomori/engine/GitHub";
import { isCommandError } from "@shigomori/engine/processes";
import { keptAnswer, keptAnswers } from "@shigomori/engine/keptAnswers";

// A wedged gh (proxy auth, SSO prompt) must not hang the readiness probe, which
// gates every PR feature. Callers moving real bytes (pr diff) pass a longer
// timeout.
export const GH_TIMEOUT_MS = 30_000;

export const gh = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.flatMap(GitHub.GitHub, (github) =>
    github.run(cwd, args, { timeout: GH_TIMEOUT_MS }),
  );

export class GithubCli extends Context.Service<
  GithubCli,
  {
    readonly readiness: Effect.Effect<GithubCliReadiness>;
    // Null when gh can be used.
    readonly unavailableReason: Effect.Effect<GhUnavailableReason | null>;
    // github.com always counts.
    readonly knownHosts: Effect.Effect<ReadonlySet<string>>;
    // So the next read sees a remote just gained (a publish) rather than a
    // cached not on GitHub.
    readonly evictRepo: (cwd: string) => Effect.Effect<void>;
    // Null when gh may be asked about the repo.
    readonly unavailableFor: (
      cwd: string,
    ) => Effect.Effect<GhUnavailableReason | "no-github-remote" | null>;
    // A failing gh call fails rather than reads as null, so the renderer asks
    // again instead of keeping every method allowed.
    readonly mergeConfig: (
      cwd: string,
    ) => Effect.Effect<
      RepoMergeConfig | null,
      GitHub.GitHubCliError | GitHub.GitHubOutputError
    >;
    // gh missing or signed out fails rather than reads as null, so the renderer
    // asks again instead of keeping a blank.
    readonly description: (
      cwd: string,
    ) => Effect.Effect<
      string | null,
      GhUnavailableError | GitHub.GitHubCliError
    >;
    // Null also for a commit GitHub doesn't have or can't tie to a user.
    readonly commitLogin: (
      cwd: string,
      hash: string,
    ) => Effect.Effect<string | null>;
    // Ungated, for the action that reads it to gate.
    readonly pullRequestOptions: (
      cwd: string,
    ) => Effect.Effect<
      PullRequestOptions,
      GitHub.GitHubCliError | Schema.SchemaError
    >;
  }
>()("sm/host/GithubCli") {}

const READINESS_TTL = Duration.seconds(30);
// Short so a gh that comes back is seen soon, long enough that a stuck one
// isn't spawned by every ask.
const UNANSWERED_PROBE_TTL = Duration.seconds(10);
const KNOWN_HOSTS_TTL = Duration.hours(1);
// Users occasionally git remote add mid-session. Without a cache, a repo with
// no GitHub remote spends the full query retry budget on every open.
const REPO_TTL = Duration.minutes(5);
const MERGE_CONFIG_TTL = Duration.hours(1);
const DESCRIPTION_TTL = Duration.hours(1);
const PULL_REQUEST_OPTIONS_TTL = Duration.minutes(5);

// A list entry GitHub couldn't resolve answers a null in its place.
const PULL_REQUEST_OPTIONS_QUERY =
  "query($owner: String!, $name: String!) { viewer { login } " +
  "repository(owner: $owner, name: $name) { " +
  "assignableUsers(first: 100) { nodes { login name } } " +
  "labels(first: 100, orderBy: {field: NAME, direction: ASC}) " +
  "{ nodes { name color description } } } }";

const nodesOf = <S extends Schema.Top>(node: S) =>
  Schema.Struct({ nodes: Schema.Array(Schema.NullOr(node)) });

const decodePullRequestOptions = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Struct({
        viewer: Schema.Struct({ login: Schema.String }),
        repository: Schema.Struct({
          assignableUsers: nodesOf(
            Schema.Struct({
              login: Schema.String,
              name: Schema.NullOr(Schema.String),
            }),
          ),
          labels: nodesOf(
            Schema.Struct({
              name: Schema.String,
              color: Schema.String,
              description: Schema.NullOr(Schema.String),
            }),
          ),
        }),
      }),
    }),
  ),
);

const make = Effect.gen(function* () {
  const engineConfig = yield* EngineConfig.Config;
  const github = yield* GitHub.GitHub;

  // github.com always counts, and alone when gh's file can't be read.
  const knownHosts = (yield* keptAnswer(
    github.knownHosts,
    KNOWN_HOSTS_TTL,
  )).pipe(Effect.orElseSucceed(() => new Set(["github.com"])));

  // gh auth token reads gh's own store, where gh auth status asks GitHub, so
  // being offline doesn't read as signed out. Asked bare first, then per known
  // host, since bare answers for one host and an Enterprise login would read as
  // none. The token is dropped unread.
  const probe = (yield* keptAnswer(
    Effect.gen(function* () {
      const installed = Option.isSome(yield* findExecutable("gh"));
      if (!installed) return { installed, authed: false };
      const asks = [
        [] as string[],
        ...[...(yield* knownHosts)].map((host) => ["--hostname", host]),
      ];
      let unanswered: GitHub.GitHubCliError | undefined;
      for (const ask of asks) {
        const answer = yield* github
          .runOn(null, ["auth", "token", ...ask], { timeout: GH_TIMEOUT_MS })
          .pipe(
            Effect.as(true),
            Effect.catch((error) =>
              Effect.sync(() => {
                if (
                  !isCommandError(error.cause) ||
                  error.cause.exitCode === null
                ) {
                  unanswered = error;
                }
                return false;
              }),
            ),
          );
        if (answer) return { installed, authed: true };
      }
      if (unanswered !== undefined) return yield* unanswered;
      return { installed, authed: false };
    }),
    READINESS_TTL,
    { failures: UNANSWERED_PROBE_TTL },
  )).pipe(Effect.orElseSucceed(() => ({ installed: true, authed: false })));

  const repos = yield* keptAnswers(github.repoOf, REPO_TTL);

  const mergeConfigs = yield* keptAnswers(
    (cwd: string) => github.repoMergeConfig(cwd, { timeout: GH_TIMEOUT_MS }),
    MERGE_CONFIG_TTL,
  );

  const pullRequestOptions = yield* keptAnswers(
    (cwd: string) =>
      github
        .run(
          cwd,
          [
            "api",
            "graphql",
            "-F",
            "owner={owner}",
            "-F",
            "name={repo}",
            "-f",
            `query=${PULL_REQUEST_OPTIONS_QUERY}`,
          ],
          { timeout: GH_TIMEOUT_MS },
        )
        .pipe(
          Effect.flatMap(decodePullRequestOptions),
          Effect.map(
            ({ data: { viewer, repository } }): PullRequestOptions => ({
              viewer: viewer.login,
              people: repository.assignableUsers.nodes.flatMap((n) =>
                n ? [n] : [],
              ),
              labels: repository.labels.nodes.flatMap((n) => (n ? [n] : [])),
            }),
          ),
        ),
    PULL_REQUEST_OPTIONS_TTL,
  );

  const commitLogins = yield* keptAnswers(
    (key: {
      readonly host: string;
      readonly owner: string;
      readonly repo: string;
      readonly hash: string;
    }) =>
      github
        .runOn(
          key.host,
          [
            "api",
            `repos/${key.owner}/${key.repo}/commits/${key.hash}`,
            "--jq",
            '.author.login // ""',
          ],
          { timeout: GH_TIMEOUT_MS },
        )
        .pipe(Effect.map((stdout) => stdout.trim() || null)),
    DESCRIPTION_TTL,
  );

  // Keyed by repo, so clones of one repo share it.
  const descriptions = yield* keptAnswers(
    (slug: string) =>
      github
        .runOn(
          slug.slice(0, slug.indexOf("/")),
          [
            "api",
            `repos/${slug.slice(slug.indexOf("/") + 1)}`,
            "--jq",
            '.description // ""',
          ],
          { timeout: GH_TIMEOUT_MS },
        )
        .pipe(Effect.map((stdout) => stdout.trim() || null)),
    DESCRIPTION_TTL,
  );

  const unavailableReason = Effect.gen(function* () {
    if (!(yield* engineConfig.device("githubCli"))) {
      return "integration-off" as const;
    }
    const { installed, authed } = yield* probe;
    if (!installed) return "gh-missing" as const;
    if (!authed) return "gh-signed-out" as const;
    return null;
  }).pipe(Effect.withSpan("GithubCli.unavailableReason"));

  const unavailableFor = Effect.fn("GithubCli.unavailableFor")(function* (
    cwd: string,
  ) {
    const reason = yield* unavailableReason;
    if (reason !== null) return reason;
    return (yield* repos.get(cwd)) === null
      ? ("no-github-remote" as const)
      : null;
  });

  return GithubCli.of({
    readiness: Effect.all([probe, unavailableReason], {
      concurrency: 2,
    }).pipe(
      Effect.map(([answer, unavailable]) => ({ ...answer, unavailable })),
      Effect.withSpan("GithubCli.readiness"),
    ),
    unavailableReason,
    knownHosts,
    evictRepo: Effect.fn("GithubCli.evictRepo")((cwd: string) =>
      repos.invalidate(cwd),
    ),
    unavailableFor,
    mergeConfig: Effect.fn("GithubCli.mergeConfig")(function* (cwd) {
      if ((yield* unavailableFor(cwd)) !== null) return null;
      return yield* mergeConfigs.get(cwd);
    }),
    // GitHub.repoOf's repo, not gh's base repo (a fork's parent).
    description: Effect.fn("GithubCli.description")(function* (cwd) {
      const reason = yield* unavailableReason;
      if (reason === "integration-off") return null;
      if (reason !== null) return yield* new GhUnavailableError({ reason });
      const info = yield* repos.get(cwd);
      if (info === null) return null;
      return yield* descriptions.get(`${info.host}/${info.owner}/${info.repo}`);
    }),
    commitLogin: Effect.fn("GithubCli.commitLogin")(function* (cwd, hash) {
      if ((yield* unavailableReason) !== null) return null;
      const info = yield* repos.get(cwd);
      if (info === null) return null;
      return yield* commitLogins
        .get({ host: info.host, owner: info.owner, repo: info.repo, hash })
        .pipe(Effect.orElseSucceed(() => null));
    }),
    pullRequestOptions: Effect.fn("GithubCli.pullRequestOptions")((cwd) =>
      pullRequestOptions.get(cwd),
    ),
  });
});

export const layer = Layer.effect(GithubCli, make);
