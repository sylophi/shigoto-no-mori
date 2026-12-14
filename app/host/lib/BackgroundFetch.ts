// Ticks only while someone is looking (a focused window here, or a peer's
// git:sweep lease): an unattended sweep spawns git and gh nobody reads, and
// whoever returns asks for a pass at that moment.
import type { Project } from "@shigomori/contracts/schemas";
import { messageOf } from "@shigomori/engine/errorDocument";
import { gitContract } from "@shigomori/contracts/modules/git";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Git from "@shigomori/engine/Git";
import * as Registry from "@shigomori/engine/Registry";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Engine from "@host/lib/Engine";
import * as PullRequestMaps from "@host/lib/githubCli/PullRequestMaps";
import { findProject, listedProjects } from "@host/lib/projects";
import * as Worktrees from "@shigomori/engine/Worktrees";
import * as Scripts from "@host/lib/Scripts";
import { autoPullWorktree } from "@host/lib/worktrees/autoPull";
import * as HostPushes from "@host/lib/HostPushes";
import { elapsedMillisUnsafe } from "@shigomori/engine/elapsed";
import { log } from "@shared/log";
import {
  ageOf as ageBetween,
  keptAnswers,
  type Stamp,
  stampOf,
} from "@shigomori/engine/keptAnswers";

// Short enough that rapid focus events don't feel stale, long enough that the
// focus, sweep and pre-action paths collapse onto one round trip.
const FRESHNESS_MS = 3_000;

// Also the staleness a peer's request tolerates, so a request landing on a host
// already ticking is nearly free. The PR maps read gh only past their own age,
// since gh is rate limited.
const SWEEP_INTERVAL_MS = 60_000;

// So a peer that renews once per interval never sees it lapse. Monotonic
// elapsed time, which no clock step ends.
const ATTENTION_LEASE_MS = 2 * SWEEP_INTERVAL_MS;

export class BackgroundFetch extends Context.Service<
  BackgroundFetch,
  {
    // Always ends in an auto-pull pass: the renderer sends it right after
    // marking a worktree, and a fetch skipped as fresh must not leave that
    // first pull waiting for the sweep.
    readonly refreshProject: (
      projectId: string,
      projectPath: string,
    ) => Effect.Effect<void>;
    // An ask that is no renewal reads every project's rows again too.
    readonly sweepForPeer: (
      renewal: boolean,
    ) => Effect.Effect<{ leaseMs: number }>;
    // Each window gaining focus rereads the rows, and the app coming back asks
    // for a pass at once.
    readonly setWindowFocused: (focused: boolean) => void;
  }
>()("sm/host/BackgroundFetch") {}

type FetchServices = Engine.Services | ChildProcessSpawner.ChildProcessSpawner;

const make = Effect.gen(function* () {
  const clock = yield* Clock.Clock;
  const pushes = yield* HostPushes.HostPushes;
  const now = () => elapsedMillisUnsafe(clock);
  const stamp = () => stampOf(clock);
  const ageOf = (at: Stamp) => ageBetween(at, stamp());
  const scripts = yield* Scripts.Scripts;
  const changes = yield* Engine.EngineChanges;
  const pullRequests = yield* PullRequestMaps.PullRequestMaps;
  const context = yield* Effect.context<FetchServices>();
  const runs = yield* FiberSet.make();
  const inbox = yield* Queue.unbounded<Effect.Effect<void>>();
  const lastFetchedAt = new Map<string, Stamp>();
  const lastPullRequestSweepAt = new Map<string, Stamp>();
  const remoteRefs = new Map<string, string>();
  // So a run of failures warns once.
  const failingProjects = new Set<string>();
  // Replaced whole on every sweep, so a worktree that stops failing drops out
  // and its next failure warns again.
  const failingAutoPulls = new Map<string, ReadonlySet<string>>();
  let attendedUntil = -Infinity;
  let windowFocused = false;
  let lastRereadAt: Stamp | undefined;

  // Never fails: a failed pull is one worktree's problem and must not read as a
  // failed fetch.
  const autoPullProject = (projectId: string, projectPath: string) =>
    Effect.gen(function* () {
      const marked = yield* (yield* Registry.Registry).marked("autoPull");
      if (marked.size === 0) {
        failingAutoPulls.delete(projectId);
        return;
      }
      const project = yield* findProject(projectId);
      const identities = yield* (yield* Worktrees.Worktrees).identityList(
        [project],
        { primaryRef: false },
      );
      const wasFailing = failingAutoPulls.get(projectId);
      const failing = new Set<string>();
      let pulled = false;
      // Sequential: marked worktrees are rare, and one git at a time keeps the
      // sweep from stacking onto the row probes the same fetch triggered.
      for (const worktree of identities.rows) {
        if (!worktree.autoPull) continue;
        const commits = yield* autoPullWorktree(
          worktree,
          () =>
            scripts.runningIn(worktree.id) > 0 ||
            changes.holding({ worktreeId: worktree.id }) !== undefined,
        ).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              failing.add(worktree.id);
              if (!wasFailing?.has(worktree.id)) {
                log.warn(`[auto-pull] ${worktree.path}: ${error.message}`);
              }
              return 0;
            }),
          ),
        );
        if (commits > 0) {
          pulled = true;
          log.info(
            `[auto-pull] ${worktree.path}: fast-forwarded ${commits} commit(s)`,
          );
        }
      }
      failingAutoPulls.set(projectId, failing);
      // A ref move the app made itself, announced as the git watcher announces
      // any.
      if (pulled) {
        yield* pushes.publish(gitContract, "projectChanged", { projectId });
      }
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          log.warn(`[auto-pull] ${projectPath}: ${messageOf(error)}`),
        ),
      ),
    );

  // Warns only on entering the failed state: lastFetchedAt advances on success
  // only, so a project that stays broken would warn on every sweep, focus and
  // navigation.
  const fetchProject = (projectId: string, projectPath: string) =>
    Effect.acquireUseRelease(
      pushes.publish(gitContract, "fetchActive", { projectId, active: true }),
      () =>
        Effect.gen(function* () {
          const git = yield* Git.Git;
          const before = yield* git.snapshotRemoteRefs(projectPath);
          yield* git.fetchAll(projectPath);
          lastFetchedAt.set(projectId, stamp());
          failingProjects.delete(projectId);
          const after = yield* git.snapshotRemoteRefs(projectPath);
          if (before !== after) {
            yield* pushes.publish(gitContract, "refsRefreshed", { projectId });
          }
          // A push or merge most often moves a PR, so moved refs read the map
          // now. Compared against the last fetch, not before, so a push from
          // here between passes counts too.
          const seen = remoteRefs.get(projectId) ?? before;
          remoteRefs.set(projectId, after);
          if (seen !== after) {
            yield* FiberSet.run(
              runs,
              pullRequests.refresh({ id: projectId, path: projectPath }),
            );
          }
          // After every successful fetch: a worktree that was dirty at the last
          // pass and is clean now has the same upstream and still wants
          // pulling.
          yield* autoPullProject(projectId, projectPath);
          return true;
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (!failingProjects.has(projectId)) {
                failingProjects.add(projectId);
                log.warn(`[fetch] ${projectPath}: ${messageOf(error)}`);
              }
              return false;
            }),
          ),
        ),
      () =>
        pushes.publish(gitContract, "fetchActive", {
          projectId,
          active: false,
        }),
    );

  // A request landing during a fetch joins it rather than spawn a second git.
  const fetches = yield* keptAnswers(
    ({ projectId, projectPath }: { projectId: string; projectPath: string }) =>
      fetchProject(projectId, projectPath),
    0,
  );
  const maybeFetchProject = (
    projectId: string,
    projectPath: string,
    maxAgeMs = FRESHNESS_MS,
  ) =>
    Effect.suspend(() => {
      const fetchedAt = lastFetchedAt.get(projectId);
      if (fetchedAt !== undefined && ageOf(fetchedAt) < maxAgeMs)
        return Effect.succeed(false);
      return fetches.get({ projectId, projectPath });
    });

  const sweepProjectPullRequests = (project: Project) =>
    Effect.suspend(() => {
      const sweptAt = lastPullRequestSweepAt.get(project.id);
      if (sweptAt !== undefined && ageOf(sweptAt) < SWEEP_INTERVAL_MS)
        return Effect.void;
      lastPullRequestSweepAt.set(project.id, stamp());
      return Effect.asVoid(pullRequests.get(project));
    });

  // A peer's request passes the sweep interval: it wants the timer's guarantee,
  // not a fresh fetch.
  const sweepProjects = (refsMaxAgeMs = FRESHNESS_MS) =>
    Effect.flatMap(listedProjects, (projects) =>
      Effect.forEach(
        projects,
        (project) =>
          Effect.all(
            [
              FiberSet.run(
                runs,
                maybeFetchProject(project.id, project.path, refsMaxAgeMs),
              ),
              FiberSet.run(runs, sweepProjectPullRequests(project)),
            ],
            { discard: true },
          ),
        { discard: true },
      ),
    ).pipe(Effect.provide(context));

  yield* Effect.forkScoped(Effect.forever(Effect.flatten(Queue.take(inbox))));
  // Initial sweep runs in the background so boot does not block loopback on
  // listing projects or compete with the first UI hydration.
  yield* Effect.forkScoped(
    Effect.sleep("1500 millis").pipe(
      Effect.andThen(sweepProjects()),
      Effect.ignoreCause,
    ),
  );
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.andThen(
        Effect.sleep(SWEEP_INTERVAL_MS),
        Effect.suspend(() =>
          windowFocused || now() < attendedUntil
            ? sweepProjects()
            : Effect.void,
        ),
      ),
    ),
  );

  // For an edit the working trees' watch missed.
  const rereadRows = Effect.flatMap(listedProjects, (projects) =>
    Effect.forEach(
      projects,
      (project) =>
        pushes.publish(worktreesContract, "filesChanged", {
          projectId: project.id,
        }),
      { discard: true },
    ),
  ).pipe(Effect.provide(context));

  return BackgroundFetch.of({
    refreshProject: Effect.fn("BackgroundFetch.refreshProject")(function* (
      projectId: string,
      projectPath: string,
    ) {
      const fetched = yield* maybeFetchProject(projectId, projectPath);
      if (!fetched) yield* autoPullProject(projectId, projectPath);
    }, Effect.provide(context)),
    sweepForPeer: Effect.fn("BackgroundFetch.sweepForPeer")(function* (
      renewal: boolean,
    ) {
      if (!renewal) yield* rereadRows;
      attendedUntil = now() + ATTENTION_LEASE_MS;
      yield* sweepProjects(SWEEP_INTERVAL_MS);
      return { leaseMs: ATTENTION_LEASE_MS };
    }),
    setWindowFocused: (focused) => {
      const wasFocused = windowFocused;
      windowFocused = focused;
      if (!focused) return;
      if (lastRereadAt === undefined || ageOf(lastRereadAt) >= FRESHNESS_MS) {
        lastRereadAt = stamp();
        Queue.offerUnsafe(inbox, rereadRows);
      }
      // Only as the app comes back, not as focus moves between its windows.
      if (!wasFocused) Queue.offerUnsafe(inbox, sweepProjects());
    },
  });
});

export const layer = Layer.effect(BackgroundFetch, make);
