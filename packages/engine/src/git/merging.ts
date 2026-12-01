import type {
  IntegrateMethod,
  MergePreview,
} from "@shigomori/contracts/schemas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { splitZ } from "../gitParse.ts";
import { GitRefusedError } from "./documents.ts";
import type { OperationArea } from "./operation.ts";
import type { RefsArea } from "./refs.ts";
import type { RunningArea } from "./running.ts";

export const makeMerging = ({
  running,
  refs,
  operation,
}: {
  readonly running: RunningArea;
  readonly refs: RefsArea;
  readonly operation: OperationArea;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { run, runLenient, withIndexLock } = running;
    const { resolveCommit, countCommits, ownCommitCounts } = refs;
    const { readOperation, refuseMidOperation, gitDir, hasStagedChanges } =
      operation;

    // `countsOnly` skips the trial merge, the slow part, for a move that
    // makes no merge (a hard reset).
    const readMergePreview = Effect.fn("Git.readMergePreview")(function* (
      worktree: string,
      ref: string,
      countsOnly = false,
    ) {
      const target = yield* resolveCommit(worktree, ref);
      const [incoming, ownCounts, merged] = yield* Effect.all(
        [
          countCommits(worktree, [`HEAD..${target}`]),
          ownCommitCounts(worktree, target),
          // Exit 1 on a conflict, so read leniently. Unrelated histories
          // fail outright, and the merge itself says why.
          countsOnly
            ? Effect.succeed("")
            : runLenient(worktree, [
                "merge-tree",
                "--write-tree",
                "--name-only",
                "--no-messages",
                "-z",
                "HEAD",
                target,
              ]),
        ],
        { concurrency: "unbounded" },
      );
      const incomingSubject =
        incoming === 1 && !countsOnly
          ? (yield* run(worktree, [
              "log",
              "-1",
              "--format=%s",
              target,
              "--",
            ])).trim()
          : null;
      const { own, merges, unpushed } = ownCounts;
      return {
        incoming,
        own,
        pushed: own - unpushed,
        ownMerges: merges,
        // Nothing printed, not even a tree: no merge to make at all.
        conflicts: merged === "" ? null : splitZ(merged).slice(1),
        incomingSubject,
      } satisfies MergePreview;
    });

    // Its callers refuse first while git already waits, so the stop found
    // is this move's.
    const stopsOnConflict = (worktree: string, args: readonly string[]) =>
      run(worktree, args).pipe(
        Effect.as(false),
        Effect.catch((error) =>
          readOperation(worktree).pipe(
            Effect.flatMap(({ operation: under, conflicted }) =>
              under === null && conflicted === 0
                ? Effect.fail(error)
                : Effect.succeed(true),
            ),
          ),
        ),
      );

    const mergeKeepingConflicts = Effect.fn("Git.mergeKeepingConflicts")(
      function* (worktree: string, ref: string) {
        return yield* withIndexLock(
          worktree,
          refuseMidOperation(worktree).pipe(
            Effect.andThen(
              stopsOnConflict(worktree, [
                "merge",
                "--no-edit",
                "--ff",
                "--end-of-options",
                ref,
              ]),
            ),
          ),
        );
      },
    );

    const mergeBranch = Effect.fn("Git.mergeBranch")(function* (input: {
      readonly worktree: string;
      readonly ref: string;
      readonly method: IntegrateMethod;
      readonly message?: string | undefined;
    }) {
      const { worktree, ref, method, message } = input;
      return yield* withIndexLock(
        worktree,
        Effect.gen(function* () {
          yield* refuseMidOperation(worktree);
          yield* resolveCommit(worktree, ref);
          switch (method) {
            case "fastForward":
              yield* run(worktree, [
                "merge",
                "--ff-only",
                "--end-of-options",
                ref,
              ]);
              return false;
            case "merge":
              return yield* stopsOnConflict(worktree, [
                "merge",
                "--no-ff",
                "--no-edit",
                "--end-of-options",
                ref,
              ]);
            case "rebase":
              return yield* stopsOnConflict(worktree, [
                "rebase",
                "--end-of-options",
                ref,
              ]);
            case "squash": {
              if (!message) {
                return yield* new GitRefusedError({
                  reason: "A squash needs a commit message.",
                });
              }
              // `--ff` over a `merge.ff` setting, which `--squash` can't
              // take.
              const stopped = yield* stopsOnConflict(worktree, [
                "merge",
                "--squash",
                "--ff",
                "--end-of-options",
                ref,
              ]);
              // The message waits where the continue reads it, should the
              // commit stop too: on a conflict, or a hook refusing it.
              const squashMessage = path.join(
                yield* gitDir(worktree),
                "SQUASH_MSG",
              );
              yield* fs.writeFileString(squashMessage, `${message}\n`);
              if (stopped) return true;
              if (!(yield* hasStagedChanges(worktree))) {
                yield* run(worktree, ["reset", "--merge"]);
                return yield* new GitRefusedError({
                  reason: `Everything on ${ref} is already on this branch.`,
                });
              }
              yield* run(worktree, ["commit", "--file", squashMessage]);
              return false;
            }
          }
        }),
      );
    });

    return { readMergePreview, mergeKeepingConflicts, mergeBranch };
  });

export type MergingArea = Effect.Success<ReturnType<typeof makeMerging>>;
