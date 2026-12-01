import { SyncConflictsError } from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { keptAnswers } from "../keptAnswers.ts";
import { GitRefusedError, NoRemoteError } from "./documents.ts";
import type { GitIndexArea } from "./gitIndex.ts";
import type { MergingArea } from "./merging.ts";
import type { OperationArea } from "./operation.ts";
import type { RefsArea } from "./refs.ts";
import type { RunningArea } from "./running.ts";
import type { WorktreeVerbsArea } from "./worktreeVerbs.ts";

export const makeRemote = ({
  running,
  worktreeVerbs,
  refs,
  operation,
  gitIndex,
  merging,
}: {
  readonly running: RunningArea;
  readonly worktreeVerbs: WorktreeVerbsArea;
  readonly refs: RefsArea;
  readonly operation: OperationArea;
  readonly gitIndex: GitIndexArea;
  readonly merging: MergingArea;
}) =>
  Effect.gen(function* () {
    const { run, withIndexLock } = running;
    // Run working-tree mutations uninterruptible so cancellation only stops
    // network steps.
    const { listRemotes } = worktreeVerbs;
    // Coalesce concurrent fetchAll calls without caching the result.
    const fetches = yield* keptAnswers(
      (repo: string) => run(repo, ["fetch", "--all", "--quiet", "--prune"]),
      0,
    );
    const fetchAll = Effect.fn("Git.fetchAll")(function* (repo: string) {
      yield* fetches.get(repo);
    });

    const push = Effect.fn("Git.push")(function* (worktree: string) {
      yield* run(worktree, ["push"]);
    });

    const pushForceWithLease = Effect.fn("Git.pushForceWithLease")(function* (
      worktree: string,
    ) {
      yield* run(worktree, ["push", "--force-with-lease"]);
    });

    // --no-overwrite-ignore prevents silently clobbering ignored files that
    // upstream now tracks.
    const fastForward = (worktree: string) =>
      run(worktree, ["merge", "--ff-only", "--no-overwrite-ignore", "@{u}"]);

    const pullFastForward = Effect.fn("Git.pullFastForward")(function* (
      worktree: string,
    ) {
      yield* run(worktree, ["fetch"]);
      yield* Effect.uninterruptible(fastForward(worktree));
    });

    const fastForwardToUpstream = Effect.fn("Git.fastForwardToUpstream")(
      function* (worktree: string) {
        yield* fastForward(worktree);
      },
    );

    const rebaseIsSafe = (worktree: string, ref: string) =>
      refs
        .ownCommitCounts(worktree, ref)
        .pipe(
          Effect.map(
            ({ own, merges, unpushed }) => merges === 0 && unpushed === own,
          ),
        );

    // Resolve explicit upstream name so merge messages and conflict markers do
    // not say "@{u}".
    const upstreamRef = (worktree: string) =>
      refs
        .upstreamName(worktree)
        .pipe(Effect.map(Option.getOrElse(() => "@{u}")));

    // Passes --ff to override user merge.ff config. Do not add trailing "--"
    // because git reads it as a second ref.
    const rebaseOrMerge = (worktree: string, ref: string) =>
      withIndexLock(
        worktree,
        Effect.uninterruptible(
          Effect.gen(function* () {
            const safe = yield* rebaseIsSafe(worktree, ref);
            // Here, after the callers' fetch, so a stop another program left
            // meanwhile isn't undone as this one's.
            yield* operation.refuseMidOperation(worktree);
            if (safe) {
              const rebased = yield* run(worktree, [
                "rebase",
                "--end-of-options",
                ref,
              ]).pipe(
                Effect.as(true),
                Effect.catch(() =>
                  operation
                    .undoStopped(worktree, "rebase")
                    .pipe(Effect.as(false)),
                ),
              );
              if (rebased) return;
            }
            yield* run(worktree, [
              "merge",
              "--ff",
              "--end-of-options",
              ref,
            ]).pipe(
              Effect.catch((error) =>
                Effect.gen(function* () {
                  // Git reports conflicts on stdout, so inspect conflicted
                  // paths to distinguish conflict from other errors.
                  const conflicted =
                    (yield* operation.conflictedPaths(worktree)).length > 0;
                  yield* operation.undoStopped(worktree, "merge");
                  return yield* conflicted
                    ? Effect.fail(new SyncConflictsError({ ref }))
                    : Effect.fail(error);
                }),
              ),
            );
          }),
        ),
      );

    const pullRebaseOrMergeAndPush = Effect.fn("Git.pullRebaseOrMergeAndPush")(
      function* (worktree: string) {
        yield* run(worktree, ["fetch"]);
        yield* rebaseOrMerge(worktree, yield* upstreamRef(worktree));
        yield* run(worktree, ["push"]);
      },
    );

    // Fetch all remotes on the repo because the primary branch may live on a
    // different remote than the worktree's upstream.
    const syncWithPrimary = Effect.fn("Git.syncWithPrimary")(function* (input: {
      readonly worktree: string;
      readonly repo: string;
      readonly primaryRef: string;
    }) {
      yield* fetchAll(input.repo);
      yield* rebaseOrMerge(input.worktree, input.primaryRef);
    });

    const mergeUpstreamKeepingConflicts = Effect.fn(
      "Git.mergeUpstreamKeepingConflicts",
    )(function* (worktree: string) {
      yield* run(worktree, ["fetch"]);
      return yield* Effect.uninterruptible(
        merging.mergeKeepingConflicts(worktree, yield* upstreamRef(worktree)),
      );
    });

    const mergePrimaryKeepingConflicts = Effect.fn(
      "Git.mergePrimaryKeepingConflicts",
    )(function* (input: {
      readonly worktree: string;
      readonly repo: string;
      readonly primaryRef: string;
    }) {
      yield* fetchAll(input.repo);
      return yield* Effect.uninterruptible(
        merging.mergeKeepingConflicts(input.worktree, input.primaryRef),
      );
    });

    // Explicit --untracked-files=normal overrides user
    // status.showUntrackedFiles config.
    const hasUncommittedOrUntracked = Effect.fn(
      "Git.hasUncommittedOrUntracked",
    )(function* (worktree: string) {
      return (
        (yield* run(worktree, [
          "status",
          "--porcelain=v1",
          "--untracked-files=normal",
        ])).trim().length > 0
      );
    });

    const overwriteFromUpstream = Effect.fn("Git.overwriteFromUpstream")(
      function* (worktree: string) {
        yield* run(worktree, ["fetch"]);
        if (yield* hasUncommittedOrUntracked(worktree)) {
          return yield* new GitRefusedError({
            reason:
              "This worktree has uncommitted or untracked changes. Commit, stash, or discard them before overwriting from upstream.",
          });
        }
        // Use full ref name so a local branch or tag named like the remote ref
        // cannot shadow it.
        const upstream = (yield* run(worktree, [
          "rev-parse",
          "--symbolic-full-name",
          "@{u}",
        ])).trim();
        yield* Effect.uninterruptible(
          gitIndex.resetHard({ worktree, ref: upstream }),
        );
      },
    );

    const publish = Effect.fn("Git.publish")(function* (input: {
      readonly worktree: string;
      readonly repo: string;
    }) {
      const [first] = yield* listRemotes(input.repo);
      if (first === undefined) return yield* new NoRemoteError();
      yield* run(input.worktree, ["push", "-u", first, "HEAD"]);
    });

    return {
      fetchAll,
      push,
      pushForceWithLease,
      pullFastForward,
      fastForwardToUpstream,
      pullRebaseOrMergeAndPush,
      syncWithPrimary,
      mergeUpstreamKeepingConflicts,
      mergePrimaryKeepingConflicts,
      hasUncommittedOrUntracked,
      overwriteFromUpstream,
      publish,
    };
  });
