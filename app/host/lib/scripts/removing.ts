import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type { Project } from "@shigomori/contracts/schemas";
import * as Registry from "@shigomori/engine/Registry";
import * as Terrier from "@shigomori/engine/Terrier";
import * as Worktrees from "@shigomori/engine/Worktrees";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import { Terminals } from "../terminals/Terminals";
import type { Mark, RunningScriptWorktree } from "./documents";
import type { Marks } from "./marks";
import type { Runs } from "./runs";

export const makeRemoving = ({
  marks,
  runs,
}: {
  readonly marks: Marks;
  readonly runs: Runs;
}) =>
  Effect.gen(function* () {
    const terminals = yield* Terminals;
    const fs = yield* FileSystem.FileSystem;
    const worktrees = yield* Worktrees.Worktrees;
    const registry = yield* Registry.Registry;
    const terrier = yield* Terrier.Terrier;
    const ledger = yield* MirrorLedger;
    // For a project gone from a list terrier couldn't answer for.
    let sources = sourcesOf(yield* registry.listed);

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
          for (const id of worktreeIds) yield* marks.assertMutable(id, busy);
        }
        yield* marks.deleting(worktreeIds, mark.kind);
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
    // one, so a worktree counts as removed only when git no longer lists it and
    // its checkout is gone from disk. An unplugged drive reads as still there.
    const findRemoved = (
      project: Project,
      candidates: readonly RunningScriptWorktree[],
    ) =>
      worktrees.identityList([project], { primaryRef: false }).pipe(
        Effect.flatMap(({ rows }) => {
          const liveIds = new Set(rows.map((identity) => identity.id));
          // A readable repo always lists its primary checkout. Empty means the
          // read failed (an unreachable repo, an index lock).
          if (liveIds.size === 0) return Effect.succeed([]);
          return Effect.filter(candidates, (candidate) =>
            liveIds.has(candidate.worktreeId)
              ? Effect.succeed(false)
              : fs.exists(candidate.worktreePath).pipe(
                  Effect.orElseSucceed(() => false),
                  Effect.map((there) => !there),
                ),
          );
        }),
      );

    // An sm rm in a terminal leaves a dev server running in a deleted cwd,
    // holding its port. A script only runs in a worktree that existed when it
    // started, so asks git nothing when nothing runs.
    const reapRemoved = Effect.gen(function* () {
      // An in-app delete or move already stopped its scripts under the
      // tombstone.
      const inflight = marks.deleteIds();
      const candidates = runs
        .worktrees()
        .filter(
          ({ worktreeId }) =>
            !inflight.has(worktreeId) && !reaping.has(worktreeId),
        );
      if (candidates.length === 0) return [];
      for (const { worktreeId } of candidates) reaping.add(worktreeId);
      return yield* Effect.gen(function* () {
        const projects = yield* registry.listed;
        const byProject = new Map<string, RunningScriptWorktree[]>();
        for (const candidate of candidates) {
          const group = byProject.get(candidate.projectId);
          if (group) group.push(candidate);
          else byProject.set(candidate.projectId, [candidate]);
        }
        const removed = (yield* Effect.forEach(
          byProject,
          ([projectId, group]) => {
            const project = projects.find((p) => p.id === projectId);
            return project ? findRemoved(project, group) : Effect.succeed([]);
          },
          { concurrency: "unbounded" },
        )).flat();
        const removedIds = new Set(removed.map((w) => w.worktreeId));
        // Released now, so a later genuine removal isn't held behind this pass.
        for (const { worktreeId } of candidates) {
          if (!removedIds.has(worktreeId)) reaping.delete(worktreeId);
        }
        yield* Effect.forEach(removed, (w) => runs.stopWorktree(w.worktreeId), {
          concurrency: "unbounded",
          discard: true,
        });
        for (const { worktreeId } of removed) runs.forgetWorktree(worktreeId);
        return removed;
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
      withDeletesInflight,
      reapRemovedProjects,
      reapRemoved,
    };
  });

const sourcesOf = (projects: ReadonlyArray<Registry.ListedProject>) =>
  new Map(projects.map(({ id, source }) => [id, source ?? "registry"]));
