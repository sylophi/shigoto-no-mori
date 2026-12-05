import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type { Project } from "@shigomori/contracts/schemas";
import * as Registry from "@shigomori/engine/Registry";
import * as Terrier from "@shigomori/engine/Terrier";
import * as Worktrees from "@shigomori/engine/Worktrees";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import { Terminals } from "../terminals/Terminals";
import { WorktreeSettingUpError } from "@shigomori/contracts/errors";
import { EngineChanges } from "../Engine";
import {
  type Mark,
  type RunningScriptWorktree,
  WorktreeBusyError,
} from "./documents";
import type { Runs } from "./runs";

export const makeRemoving = (runs: Runs) =>
  Effect.gen(function* () {
    const changes = yield* EngineChanges;
    const terminals = yield* Terminals;
    const fs = yield* FileSystem.FileSystem;
    const worktrees = yield* Worktrees.Worktrees;
    const registry = yield* Registry.Registry;
    const terrier = yield* Terrier.Terrier;
    const ledger = yield* MirrorLedger;
    // For a project gone from a list terrier couldn't answer for.
    let sources = sourcesOf(yield* registry.listed);

    // A create run in progress counts too: removing or moving the folder would
    // pull the checkout out from under it.
    const assertWorktreeMutable = Effect.fn("Scripts.assertWorktreeMutable")(
      function* (worktreeId: string, busyMessage: string) {
        const hold = changes.holding({ worktreeId });
        if (hold === undefined) return;
        return yield* hold.busy.kind === "create"
          ? new WorktreeSettingUpError()
          : new WorktreeBusyError({ reason: busyMessage });
      },
    );

    // Scripts stop before the mutation, or a dev server outlives its worktree
    // or keeps running in the old path. A delete's mirrors stop right before
    // its files go (mirror/onDelete.ts), so a refused delete leaves them
    // running.
    const withDeletesInflight = Effect.fn("Scripts.withDeletesInflight")(
      function* <A, E, R, E2, R2>(
        worktreeIds: readonly string[],
        mark: Mark,
        run: Effect.Effect<A, E, R>,
        mirrorsAfter: (result: A) => Effect.Effect<unknown, E2, R2>,
      ) {
        const { busy } = mark;
        if (busy !== undefined) {
          for (const id of worktreeIds) yield* assertWorktreeMutable(id, busy);
        }
        yield* changes.hold(
          worktreeIds.map((worktreeId) => ({ worktreeId })),
          mark.kind,
        );
        // The roots vanish under the mutation, so mirror bookkeeping must not
        // read a move as a removal.
        yield* Effect.acquireRelease(
          Effect.sync(() => ledger.holdRootChecks(worktreeIds)),
          (releaseRoots) => Effect.sync(releaseRoots),
        );
        yield* Effect.forEach(worktreeIds, runs.stopWorktree, {
          concurrency: "unbounded",
          discard: true,
        });
        const result = yield* run;
        // A gone project's terminals close as its removal is reaped.
        yield* terminals.closeMissing(() => false);
        yield* mirrorsAfter(result);
        return result;
      },
      Effect.scoped,
    );

    // Held for the whole pass: a kill can take seconds and git enumeration can
    // overlap the next watcher event, so two passes would both reap the same
    // worktree.
    const reaping = new Set<string>();

    // Killing a dev server the user still uses is worse than leaving a stray
    // one, so a worktree with a script up counts as removed only when git no
    // longer lists it and its checkout is gone from disk. An unplugged drive
    // reads as still there. One that only holds how its runs ended goes with
    // git's word alone, since forgetting that costs nothing.
    const findRemoved = (
      project: Project,
      running: readonly RunningScriptWorktree[],
      ended: readonly string[],
    ) =>
      worktrees.identityList([project], { primaryRef: false }).pipe(
        Effect.flatMap(({ rows }) => {
          const liveIds = new Set(rows.map((identity) => identity.id));
          // A readable repo always lists its primary checkout. Empty means the
          // read failed (an unreachable repo, an index lock).
          if (liveIds.size === 0)
            return Effect.succeed({ running: [], ended: [] });
          return Effect.map(
            Effect.filter(running, (candidate) =>
              liveIds.has(candidate.worktreeId)
                ? Effect.succeed(false)
                : fs.exists(candidate.worktreePath).pipe(
                    Effect.orElseSucceed(() => false),
                    Effect.map((there) => !there),
                  ),
            ),
            (gone) => ({
              running: gone,
              ended: ended.filter((worktreeId) => !liveIds.has(worktreeId)),
            }),
          );
        }),
      );

    // An sm rm in a terminal leaves a dev server running in a deleted cwd,
    // holding its port, and what the host kept of the worktree's ended runs
    // would pass to the next checkout at that path. Asks git nothing when no
    // worktree has a run up or kept.
    const reapRemoved = Effect.gen(function* () {
      // An in-app delete or move already stopped its scripts under the
      // tombstone.
      const free = ({ worktreeId }: { readonly worktreeId: string }) =>
        changes.holding({ worktreeId }) === undefined &&
        !reaping.has(worktreeId);
      const candidates = runs.worktrees().filter(free);
      const up = new Set(candidates.map(({ worktreeId }) => worktreeId));
      const kept = runs
        .endedWorktrees()
        .filter((worktree) => free(worktree) && !up.has(worktree.worktreeId));
      if (candidates.length === 0 && kept.length === 0) return [];
      for (const { worktreeId } of candidates) reaping.add(worktreeId);
      return yield* Effect.gen(function* () {
        const projects = yield* registry.listed;
        const removed = yield* Effect.forEach(
          projects,
          (project) => {
            const here = <W extends { readonly projectId: string }>(
              worktree: W,
            ) => worktree.projectId === project.id;
            const running = candidates.filter(here);
            const ended = kept.filter(here).map((w) => w.worktreeId);
            return running.length === 0 && ended.length === 0
              ? Effect.succeed({ running: [], ended: [] })
              : findRemoved(project, running, ended);
          },
          { concurrency: "unbounded" },
        );
        const gone = removed.flatMap(({ running }) => running);
        const removedIds = new Set(gone.map((w) => w.worktreeId));
        // Released now, so a later genuine removal isn't held behind this pass.
        for (const { worktreeId } of candidates) {
          if (!removedIds.has(worktreeId)) reaping.delete(worktreeId);
        }
        yield* Effect.forEach(gone, (w) => runs.stopWorktree(w.worktreeId), {
          concurrency: "unbounded",
          discard: true,
        });
        for (const worktreeId of [
          ...removedIds,
          ...removed.flatMap(({ ended }) => ended),
        ]) {
          runs.forgetWorktree(worktreeId);
        }
        return gone;
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            for (const { worktreeId } of candidates) reaping.delete(worktreeId);
          }),
        ),
      );
    }).pipe(Effect.withSpan("Scripts.reapRemoved"));

    // Gone is what a fresh list no longer names, except a terrier project
    // missing from a list terrier couldn't answer for. Only runs from before
    // the list read, so a project added again meanwhile keeps a run started
    // since.
    const reapRemovedProjects = Effect.gen(function* () {
      const runsBefore = runs
        .running()
        .filter(({ interactive }) => interactive);
      const listing = yield* terrier.listing;
      const projects = yield* registry.listedOver(listing);
      const sourceOf = sources;
      sources = sourcesOf(projects);
      const listed = new Set(projects.map(({ id }) => id));
      const terrierTold = Option.isNone(listing.trouble);
      const gone = (projectId: string) =>
        !listed.has(projectId) &&
        (terrierTold || sourceOf.get(projectId) === "registry");
      yield* runs.stopRuns(
        new Set(
          runsBefore
            .filter(({ projectId }) => gone(projectId))
            .map(({ runId }) => runId),
        ),
      );
      runs.forgetProjects(gone);
      yield* terminals.closeMissing(gone);
    }).pipe(Effect.withSpan("Scripts.reapRemovedProjects"));

    return {
      assertWorktreeMutable,
      withDeletesInflight,
      reapRemovedProjects,
      reapRemoved,
    };
  });

const sourcesOf = (projects: ReadonlyArray<Registry.ListedProject>) =>
  new Map(projects.map(({ id, source }) => [id, source ?? "registry"]));
