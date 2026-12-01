import type { GitOperationState } from "@shigomori/contracts/schemas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { canonicalPath } from "../canonicalPath.ts";
import { splitZ } from "../gitParse.ts";
import { GitRefusedError, stderrOf } from "./documents.ts";
import { type RunningArea, waitingForIndex } from "./running.ts";

// Ordered by specificity: rebase-apply/applying distinguishes git am from
// rebase.
const OPERATION_MARKERS: { path: string; operation: string }[] = [
  { path: "rebase-merge", operation: "rebase" },
  { path: "rebase-apply/applying", operation: "git am" },
  { path: "rebase-apply", operation: "rebase" },
  { path: "MERGE_HEAD", operation: "merge" },
  { path: "CHERRY_PICK_HEAD", operation: "cherry-pick" },
  { path: "REVERT_HEAD", operation: "revert" },
  { path: "sequencer", operation: "cherry-pick or revert" },
  { path: "BISECT_LOG", operation: "bisect" },
];

const CONTINUABLE = new Set([
  "merge",
  "rebase",
  "cherry-pick",
  "revert",
  "squash",
]);

const NO_EDITOR = { env: { GIT_EDITOR: "true" } };

export const makeOperation = ({ running }: { readonly running: RunningArea }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { run, withIndexLock, refreshIndex } = running;

    const there = (file: string) =>
      fs.exists(file).pipe(Effect.orElseSucceed(() => false));

    const gitDir = Effect.fn("Git.gitDir")(function* (worktree: string) {
      return canonicalPath(
        (yield* run(worktree, ["rev-parse", "--absolute-git-dir"])).trim(),
      );
    });

    const conflictedPaths = Effect.fn("Git.conflictedPaths")(function* (
      worktree: string,
    ) {
      return splitZ(
        // diff-files avoids writing back the index stat cache.
        yield* run(worktree, [
          "diff-files",
          "--name-only",
          "--diff-filter=U",
          "-z",
        ]),
      );
    });

    const hasStagedChanges = Effect.fn("Git.hasStagedChanges")(function* (
      worktree: string,
    ) {
      return (
        (yield* run(worktree, ["diff", "--cached", "--name-only", "-z"])) !== ""
      );
    });

    const operationInProgress = Effect.fn("Git.operationInProgress")(function* (
      dir: string,
    ) {
      const names = new Set(
        yield* fs
          .readDirectory(dir)
          .pipe(Effect.orElseSucceed((): string[] => [])),
      );
      if (
        names.has("rebase-apply") &&
        (yield* there(path.join(dir, "rebase-apply", "applying")))
      ) {
        names.add("rebase-apply/applying");
      }
      return (
        OPERATION_MARKERS.find(({ path: marker }) => names.has(marker))
          ?.operation ?? null
      );
    });

    const undoStopped = Effect.fn("Git.undoStopped")(function* (
      worktree: string,
      verb: "rebase" | "merge" | "revert" | "cherry-pick",
    ) {
      if ((yield* operationInProgress(yield* gitDir(worktree))) !== verb) {
        return;
      }
      yield* refreshIndex(worktree);
      yield* waitingForIndex(run(worktree, [verb, "--abort"])).pipe(
        Effect.mapError(
          () =>
            new GitRefusedError({
              reason: `The ${verb} stopped part-way and couldn't be undone, so the worktree is still in it. Continue or abort it from the banner.`,
            }),
        ),
      );
    });

    // merge --squash leaves only SQUASH_MSG without MERGE_HEAD.
    // Remove stale SQUASH_MSG once nothing is staged or conflicted.
    const squashPending = (worktree: string, dir: string, conflicted: number) =>
      Effect.gen(function* () {
        const message = path.join(dir, "SQUASH_MSG");
        if (!(yield* there(message))) return false;
        if (conflicted > 0 || (yield* hasStagedChanges(worktree))) return true;
        yield* fs.remove(message, { force: true });
        return false;
      });

    const rebasingBranch = (dir: string) =>
      Effect.gen(function* () {
        const names = yield* Effect.forEach(
          ["rebase-merge", "rebase-apply"],
          (state) =>
            fs.readFileString(path.join(dir, state, "head-name")).pipe(
              Effect.map((text) => text.trim()),
              Effect.orElseSucceed(() => ""),
            ),
          { concurrency: 2 },
        );
        const name = names.find((n) => n.startsWith("refs/heads/"));
        return name === undefined ? null : name.slice("refs/heads/".length);
      });

    const readOperation = Effect.fn("Git.readOperation")(function* (
      worktree: string,
    ) {
      const [dir, conflictedList] = yield* Effect.all(
        [gitDir(worktree), conflictedPaths(worktree)],
        { concurrency: 2 },
      );
      const conflicted = conflictedList.length;
      const operation =
        (yield* operationInProgress(dir)) ??
        ((yield* squashPending(worktree, dir, conflicted)) ? "squash" : null);
      return {
        operation,
        continuable: operation !== null && CONTINUABLE.has(operation),
        conflicted,
        rebasing: operation === "rebase" ? yield* rebasingBranch(dir) : null,
      } satisfies GitOperationState;
    });

    const refuseMidOperation = Effect.fn("Git.refuseMidOperation")(function* (
      worktree: string,
    ) {
      const { operation, conflicted } = yield* readOperation(worktree);
      if (operation !== null) {
        return yield* new GitRefusedError({
          reason: `Finish or abort the ${operation} first.`,
        });
      }
      if (conflicted > 0) {
        return yield* new GitRefusedError({
          reason: "Resolve the conflicted files first.",
        });
      }
    });

    const continueOperation = Effect.fn("Git.continueOperation")(function* (
      worktree: string,
    ) {
      yield* withIndexLock(
        worktree,
        Effect.gen(function* () {
          const { operation, conflicted } = yield* readOperation(worktree);
          if (conflicted > 0) {
            return yield* new GitRefusedError({
              reason: "Resolve the conflicted files first.",
            });
          }
          switch (operation) {
            // --cleanup=strip drops git's "# Conflicts:" comment lines.
            case "merge":
              yield* run(
                worktree,
                ["commit", "--no-edit", "--cleanup=strip"],
                NO_EDITOR,
              );
              return;
            case "squash":
              yield* run(worktree, [
                "commit",
                "--file",
                path.join(yield* gitDir(worktree), "SQUASH_MSG"),
              ]);
              return;
            case "rebase":
              yield* run(worktree, ["rebase", "--continue"], NO_EDITOR);
              return;
            // Skip when conflict resolution made the commit empty, since git
            // refuses to commit it.
            case "cherry-pick":
            case "revert":
              if (!(yield* hasStagedChanges(worktree))) {
                yield* run(worktree, [operation, "--skip"]);
                return;
              }
              yield* run(worktree, [operation, "--continue"], NO_EDITOR);
              return;
            default:
              return yield* new GitRefusedError({
                reason: "There is nothing here to continue.",
              });
          }
        }),
      );
    });

    const abortOperation = Effect.fn("Git.abortOperation")(function* (
      worktree: string,
    ) {
      yield* withIndexLock(
        worktree,
        Effect.gen(function* () {
          const { operation } = yield* readOperation(worktree);
          yield* refreshIndex(worktree);
          switch (operation) {
            case "merge":
            case "rebase":
            case "cherry-pick":
            case "revert":
              yield* run(worktree, [operation, "--abort"]);
              return;
            case "git am":
              yield* run(worktree, ["am", "--abort"]);
              return;
            case "squash":
              yield* run(worktree, ["reset", "--merge"]);
              return;
            case "bisect":
              yield* run(worktree, ["bisect", "reset"]);
              return;
            case "cherry-pick or revert":
              yield* run(worktree, ["cherry-pick", "--abort"]);
              return;
            default:
              return yield* new GitRefusedError({
                reason: "There is nothing here to abort.",
              });
          }
        }),
      );
    });

    const resolveConflict = Effect.fn("Git.resolveConflict")(function* (input: {
      readonly worktree: string;
      readonly path: string;
      readonly side: "mine" | "theirs" | "as-is";
    }) {
      const { worktree, path: file, side } = input;
      yield* withIndexLock(
        worktree,
        Effect.gen(function* () {
          const add = run(worktree, ["--literal-pathspecs", "add", "--", file]);
          if (side === "as-is") {
            yield* add;
            return;
          }
          const operation = yield* operationInProgress(yield* gitDir(worktree));
          // During a rebase, git's --ours/--theirs are inverted relative to the
          // worktree's branch.
          const ours = (side === "mine") !== (operation === "rebase");
          const checkedOut = yield* run(worktree, [
            "--literal-pathspecs",
            "checkout",
            ours ? "--ours" : "--theirs",
            "--",
            file,
          ]).pipe(
            Effect.as(true),
            Effect.catchTags({
              GitCommandError: (error) =>
                /does not have (our|their) version/.test(stderrOf(error))
                  ? run(worktree, [
                      "--literal-pathspecs",
                      "rm",
                      "--quiet",
                      "--",
                      file,
                    ]).pipe(Effect.as(false))
                  : Effect.fail(error),
            }),
          );
          if (checkedOut) yield* add;
        }),
      );
    });

    return {
      gitDir,
      rebasingBranch,
      conflictedPaths,
      hasStagedChanges,
      operationInProgress,
      undoStopped,
      readOperation,
      refuseMidOperation,
      continueOperation,
      abortOperation,
      resolveConflict,
    };
  });

export type OperationArea = Effect.Success<ReturnType<typeof makeOperation>>;
