import { githubCliContract } from "@shigomori/contracts/modules/githubCli";
import {
  isFromThisRepository,
  matchesMapEntry,
  type Project,
  type PullRequest,
  type PullRequestDetail,
  toSlimPullRequest,
} from "@shigomori/contracts/schemas";
import * as Git from "@shigomori/engine/Git";
import type * as GitHub from "@shigomori/engine/GitHub";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as HostPushes from "../HostPushes";
import {
  ageOf,
  keptAnswers,
  type Stamp,
  stamp as now,
} from "@shigomori/engine/keptAnswers";
import * as GithubCli from "./GithubCli";
import {
  pullRequestMapsEqual,
  readBranchPullRequest,
  readProjectPullRequests,
  type SignedUrls,
  withSignedImages,
} from "./pullRequests";

export type ProjectRef = Pick<Project, "id" | "path">;
type PullRequestMap = ReadonlyMap<string, PullRequest>;
type BranchReadError = Effect.Error<ReturnType<typeof readBranchPullRequest>>;

export class PullRequestMaps extends Context.Service<
  PullRequestMaps,
  {
    readonly get: (project: ProjectRef) => Effect.Effect<PullRequestMap>;
    // A failed read answers the last map and leaves it to be read again.
    readonly refresh: (project: ProjectRef) => Effect.Effect<PullRequestMap>;
    readonly branchPullRequest: (
      project: ProjectRef,
      branch: string,
    ) => Effect.Effect<PullRequestDetail | null, BranchReadError>;
    readonly retitled: (
      project: ProjectRef,
      branch: string,
      title: string,
    ) => Effect.Effect<void>;
    readonly moved: (project: ProjectRef) => Effect.Effect<void>;
  }
>()("sm/host/PullRequestMaps") {}

// Aged by whichever clock reads older: a Mac's monotonic clock skips sleep, and
// the wall clock can step backward.
const MAP_TTL_MS = 5 * 60_000;

const make = Effect.gen(function* () {
  const cli = yield* GithubCli.GithubCli;
  const pushes = yield* HostPushes.HostPushes;
  const gh = yield* Effect.context<
    Git.Git | GitHub.GitHub | ChildProcessSpawner.ChildProcessSpawner
  >();
  const git = yield* Git.Git;
  const worktrees = yield* EngineWorktrees.Worktrees;
  const maps = new Map<
    string,
    { readonly value: PullRequestMap; readonly readAt: Stamp | null }
  >();
  // Bumped by every change that isn't a whole read: a read that started before
  // one is older than what it would overwrite, and is dropped.
  const generations = new Map<string, number>();
  // So the next good read announces even when it equals the stored map.
  const gated = new Set<string>();
  const signedUrls: SignedUrls = new Map();
  const none: PullRequestMap = new Map();

  const generation = (project: ProjectRef) => generations.get(project.id) ?? 0;
  const bump = (project: ProjectRef) =>
    generations.set(project.id, generation(project) + 1);

  const announce = (project: ProjectRef) =>
    pushes.publish(githubCliContract, "projectPullRequestsRefreshed", {
      projectId: project.id,
    });

  const followBases = (project: ProjectRef, value: PullRequestMap) =>
    Effect.gen(function* () {
      const registered = yield* worktrees.resolveProjectById(
        yield* worktrees.nowhere,
        project.id,
      );
      const [{ primaryBranch }, bases, { locals }] = yield* Effect.all(
        [
          worktrees.primaryTarget(registered),
          git.branchBases(project.path),
          git.branchRefs(project.path),
        ],
        { concurrency: "unbounded" },
      );
      for (const branch of locals) {
        const pr = value.get(branch);
        if (branch === primaryBranch || pr?.state !== "OPEN") continue;
        if (!isFromThisRepository(pr)) continue;
        const base =
          pr.baseRefName === primaryBranch ? undefined : pr.baseRefName;
        if (bases.get(branch) === base) continue;
        yield* git.setBranchBase(project.path, branch, base ?? null);
      }
    }).pipe(Effect.ignore);

  const write = (
    project: ProjectRef,
    value: PullRequestMap,
    readAt: Stamp | null,
    options: { readonly checkBases?: boolean } = {},
  ) =>
    Effect.suspend(() => {
      const last = maps.get(project.id);
      maps.set(project.id, { value, readAt });
      const shown = !gated.delete(project.id) && last !== undefined;
      const unchanged = shown && pullRequestMapsEqual(last.value, value);
      return Effect.andThen(
        unchanged ? Effect.void : announce(project),
        unchanged || options.checkBases === false
          ? Effect.void
          : followBases(project, value),
      );
    });

  // Concurrent reads for the same project share one gh pass. The generation
  // is in the key, so a read asked after a bump never joins one from before.
  const reads = yield* keptAnswers(
    ({
      project,
      started,
    }: {
      readonly project: ProjectRef;
      readonly started: number;
    }) =>
      Effect.gen(function* () {
        const readAt = yield* now;
        const value = yield* readProjectPullRequests(project.path).pipe(
          Effect.provide(gh),
        );
        const last = maps.get(project.id)?.value ?? none;
        if (value === null || generation(project) !== started) return last;
        yield* write(project, value, readAt);
        return value;
      }),
    0,
  );

  const read = (project: ProjectRef) =>
    reads.get({ project, started: generation(project) });

  const ready = Effect.fnUntraced(function* (project: ProjectRef) {
    if ((yield* cli.unavailableFor(project.path)) === null) return true;
    gated.add(project.id);
    return false;
  });

  const signer = (body: string, bodyHTML: string) =>
    Effect.map(now, (at) => withSignedImages(body, bodyHTML, signedUrls, at));

  const branchReads = yield* keptAnswers(
    ({
      project,
      branch,
      started,
    }: {
      readonly project: ProjectRef;
      readonly branch: string;
      readonly started: number;
    }) =>
      Effect.gen(function* () {
        if (!(yield* ready(project))) return null;
        const answer = yield* readBranchPullRequest(
          project.path,
          branch,
          signer,
        ).pipe(Effect.provide(gh));
        const last = maps.get(project.id);
        const entry = last?.value.get(branch);
        // The branch's read doesn't ask for its stack, so the map's stands.
        const pr =
          answer && entry?.number === answer.number && entry.stack !== undefined
            ? { ...answer, stack: entry.stack }
            : answer;
        if (
          last &&
          generation(project) === started &&
          !matchesMapEntry(pr, entry)
        ) {
          const value = new Map(last.value);
          if (pr === null) value.delete(branch);
          else value.set(branch, toSlimPullRequest(pr));
          bump(project);
          yield* write(project, value, last.readAt);
        }
        return pr;
      }),
    0,
  );

  return PullRequestMaps.of({
    get: Effect.fn("PullRequestMaps.get")(function* (project: ProjectRef) {
      if (!(yield* ready(project))) return none;
      const last = maps.get(project.id);
      if (last?.readAt && ageOf(last.readAt, yield* now) < MAP_TTL_MS) {
        return last.value;
      }
      return yield* read(project);
    }),
    refresh: Effect.fn("PullRequestMaps.refresh")(function* (
      project: ProjectRef,
    ) {
      if (!(yield* ready(project))) return none;
      return yield* read(project);
    }),
    branchPullRequest: Effect.fn("PullRequestMaps.branchPullRequest")(
      function* (project: ProjectRef, branch: string) {
        return yield* branchReads.get({
          project,
          branch,
          started: generation(project),
        });
      },
    ),
    retitled: Effect.fn("PullRequestMaps.retitled")(function* (
      project: ProjectRef,
      branch: string,
      title: string,
    ) {
      const last = maps.get(project.id);
      const pr = last?.value.get(branch);
      if (!last || !pr || pr.title === title) return;
      bump(project);
      const value = new Map(last.value).set(branch, { ...pr, title });
      yield* write(project, value, last.readAt, { checkBases: false });
    }),
    moved: Effect.fn("PullRequestMaps.moved")(function* (project: ProjectRef) {
      bump(project);
      const last = maps.get(project.id);
      if (last) maps.set(project.id, { value: last.value, readAt: null });
      yield* announce(project);
    }),
  });
});

export const layer = Layer.effect(PullRequestMaps, make);
