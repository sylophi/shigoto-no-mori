import { pluralize } from "@shigomori/contracts/words";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { splitLines, splitZ } from "../gitParse.ts";
import { isUntracked } from "@shigomori/contracts/schemas";
import {
  ABSENT_REF,
  DISCARD_REF_PREFIX,
  DISCARD_SNAPSHOTS_KEPT,
  GitCommandError,
  GitRefusedError,
  listed,
  NestedRepositoryError,
  SHOWN,
  stderrOf,
  UndoRefusedError,
} from "./documents.ts";
import type { OperationArea } from "./operation.ts";
import type { RunningArea } from "./running.ts";
import type { RefsArea } from "./refs.ts";
import type { WorkingTreeArea } from "./workingTree.ts";

export const makeGitIndex = ({
  running,
  refs,
  operation,
  workingTree,
}: {
  readonly running: RunningArea;
  readonly refs: RefsArea;
  readonly operation: OperationArea;
  readonly workingTree: WorkingTreeArea;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { run, runChunked, withIndexLock, refreshIndex } = running;
    const { verifyRev, refTip, isAncestor, headAt, resolveCommit } = refs;
    const { status } = workingTree;
    const resetSoft = Effect.fn("Git.resetSoft")(function* (input: {
      readonly worktree: string;
      readonly target: string;
      readonly expectHead?: string | undefined;
    }) {
      const { worktree, target, expectHead } = input;
      return yield* withIndexLock(
        worktree,
        Effect.gen(function* () {
          yield* operation.refuseMidOperation(worktree);
          const head = yield* headAt(worktree, expectHead);
          const onLine = (a: string, b: string) =>
            isAncestor(worktree, a, b).pipe(Effect.orElseSucceed(() => false));
          const backwards = yield* onLine(target, head);
          const forwards =
            !backwards && expectHead !== undefined
              ? yield* onLine(head, target)
              : false;
          if (!backwards && !forwards) {
            return yield* new UndoRefusedError({ reason: "off-history" });
          }
          const [older, newer] = backwards ? [target, head] : [head, target];
          // Undo or redo a single top-level merge whole with reset --keep so it
          // does not stage the other parent.
          const [firstParent, olderTip, hasSecondParent] = yield* Effect.all(
            [
              verifyRev(worktree, `${newer}^1`).pipe(
                Effect.orElseSucceed(() => undefined),
              ),
              verifyRev(worktree, older),
              verifyRev(worktree, `${newer}^2`).pipe(
                Effect.as(true),
                Effect.orElseSucceed(() => false),
              ),
            ],
            { concurrency: 3 },
          );
          const wholeMerge =
            firstParent !== undefined &&
            olderTip === firstParent &&
            hasSecondParent;
          if (wholeMerge) {
            yield* refreshIndex(worktree);
            yield* run(worktree, [
              "reset",
              "--keep",
              "--end-of-options",
              target,
            ]);
            return head;
          }
          const merges = yield* run(worktree, [
            "rev-list",
            "--merges",
            "--count",
            "--end-of-options",
            `${older}..${newer}`,
          ]);
          if (merges.trim() !== "0") {
            return yield* new UndoRefusedError({ reason: "across-merge" });
          }
          yield* run(worktree, ["reset", "--soft", "--end-of-options", target]);
          return head;
        }),
      );
    });

    const snapshotPaths = (worktree: string, paths: readonly string[]) =>
      Effect.scoped(
        Effect.gen(function* () {
          const scratch = yield* fs
            .makeTempDirectoryScoped({ prefix: "shigomori-discard-" })
            .pipe(Effect.orDie);
          const env = {
            GIT_INDEX_FILE: path.join(scratch, "index"),
            // Explicit identity so repos without user.name can still snapshot.
            GIT_AUTHOR_NAME: "Shigoto no Mori",
            GIT_AUTHOR_EMAIL: "shigomori@localhost",
            GIT_COMMITTER_NAME: "Shigoto no Mori",
            GIT_COMMITTER_EMAIL: "shigomori@localhost",
          };
          const head = yield* refTip(worktree, "HEAD");
          yield* run(
            worktree,
            Option.isSome(head)
              ? ["read-tree", "HEAD"]
              : ["read-tree", "--empty"],
            { env },
          );
          yield* runChunked(worktree, ["add", "-A"], paths, { env });
          const tree = (yield* run(worktree, ["write-tree"], { env })).trim();
          const message = `Discarded from ${path.basename(worktree)}: ${pluralize(paths.length, "file")}`;
          const snapshot = (yield* run(
            worktree,
            [
              "commit-tree",
              tree,
              "-m",
              message,
              ...(Option.isSome(head) ? ["-p", head.value] : []),
            ],
            { env },
          )).trim();
          // Compare-and-set on sequential numbers avoids clock ordering issues
          // and cross-worktree collisions.
          const numbered = run(worktree, [
            "for-each-ref",
            "--format=%(refname)",
            DISCARD_REF_PREFIX,
          ]).pipe(
            Effect.map((stdout) =>
              splitLines(stdout).flatMap((ref) => {
                const name = ref.slice(DISCARD_REF_PREFIX.length);
                return /^[1-9]\d*$/.test(name) ? [Number(name)] : [];
              }),
            ),
          );
          const highest = (yield* numbered).reduce((a, b) => Math.max(a, b), 0);
          yield* run(worktree, [
            "update-ref",
            `${DISCARD_REF_PREFIX}${highest + 1}`,
            snapshot,
            ABSENT_REF,
          ]);
          yield* numbered.pipe(
            Effect.flatMap((numbers) =>
              Effect.forEach(
                numbers.toSorted((a, b) => b - a).slice(DISCARD_SNAPSHOTS_KEPT),
                (n) =>
                  run(worktree, [
                    "update-ref",
                    "-d",
                    `${DISCARD_REF_PREFIX}${n}`,
                  ]),
              ),
            ),
            Effect.ignore,
          );
          return snapshot;
        }),
      );

    const discard = Effect.fn("Git.discard")(function* (input: {
      readonly worktree: string;
      readonly paths: readonly string[];
    }) {
      const { worktree, paths } = input;
      return yield* withIndexLock(
        worktree,
        Effect.gen(function* () {
          // git clean skips nested repos, which would leave a partial discard.
          const nested = (yield* runChunked(
            worktree,
            ["ls-files", "-z", "--others", "--exclude-standard"],
            paths,
          ))
            .flatMap(splitZ)
            .filter((p) => p.endsWith("/"));
          if (nested.length > 0) {
            return yield* new NestedRepositoryError({
              paths: nested.slice(0, SHOWN),
              count: nested.length,
            });
          }
          const snapshot = yield* snapshotPaths(worktree, paths);
          // Split tracked and untracked because restore rejects untracked paths
          // and clean ignores tracked ones.
          yield* runChunked(worktree, ["reset", "-q"], paths);
          const tracked = new Set(
            (yield* runChunked(worktree, ["ls-files", "-z"], paths)).flatMap(
              splitZ,
            ),
          );
          const untracked = paths.filter((p) => !tracked.has(p));
          if (tracked.size > 0)
            yield* runChunked(
              worktree,
              ["restore", "--worktree"],
              [...tracked],
            );
          if (untracked.length > 0)
            yield* runChunked(worktree, ["clean", "-fdq"], untracked);
          return snapshot;
        }),
      );
    });

    // --root diffs an orphan (unborn-branch) snapshot against the empty tree.
    const restoreSnapshot = (worktree: string, snapshot: string) =>
      Effect.gen(function* () {
        const fields = splitZ(
          yield* run(worktree, [
            "diff-tree",
            "-r",
            "-z",
            "--root",
            "--no-commit-id",
            "--no-renames",
            "--name-status",
            "--end-of-options",
            snapshot,
            "--",
          ]),
        );
        const restore: string[] = [];
        const remove: string[] = [];
        for (let i = 0; i + 1 < fields.length; i += 2) {
          const [state, file] = [fields[i], fields[i + 1]];
          if (!state || !file) continue;
          (state.startsWith("D") ? remove : restore).push(file);
        }
        if (restore.length > 0) {
          yield* runChunked(
            worktree,
            ["restore", "--worktree", `--source=${snapshot}`],
            restore,
          );
        }
        yield* Effect.forEach(remove, (file) =>
          fs.remove(path.join(worktree, file), { force: true }),
        );
      });

    const restoreDiscard = Effect.fn("Git.restoreDiscard")(function* (input: {
      readonly worktree: string;
      readonly snapshot: string;
    }) {
      yield* withIndexLock(
        input.worktree,
        restoreSnapshot(input.worktree, input.snapshot),
      );
    });

    const resetHard = Effect.fn("Git.resetHard")(function* (input: {
      readonly worktree: string;
      readonly ref: string;
      readonly expectHead?: string | undefined;
      readonly restore?: string | undefined;
    }) {
      const { worktree, ref, expectHead, restore } = input;
      return yield* withIndexLock(
        worktree,
        Effect.gen(function* () {
          // Run refusals before status so an abort cannot leave status's
          // index.lock behind.
          const [, previousHead, target] = yield* Effect.all(
            [
              operation.refuseMidOperation(worktree),
              headAt(worktree, expectHead),
              resolveCommit(worktree, ref),
            ],
            { concurrency: "unbounded" },
          );
          const changed = yield* status(worktree);
          // --no-renames ensures rename targets appear as A, and ls-files -o
          // avoids case-insensitive APFS false positives.
          const added = splitZ(
            yield* run(worktree, [
              "diff",
              "--name-only",
              "--no-renames",
              "--diff-filter=A",
              "-z",
              "HEAD",
              target,
            ]),
          );
          const others = (extra: readonly string[]) =>
            runChunked(
              worktree,
              ["ls-files", "-z", "--others", "--exclude-standard", ...extra],
              added,
            ).pipe(Effect.map((out) => out.flatMap(splitZ)));
          // git add -N files look untracked in status but are index entries
          // that reset --hard deletes.
          const intentToAdd = run(worktree, [
            "diff",
            "--name-only",
            "--no-renames",
            "--diff-filter=A",
            "-z",
          ]).pipe(Effect.map(splitZ));
          const [overwritten, ignored, intended] = yield* Effect.all(
            [others([]), others(["--ignored"]), intentToAdd],
            { concurrency: 3 },
          );
          if (ignored.length > 0) {
            return yield* new GitRefusedError({
              reason: `This would replace ignored local file(s) that ${ref} tracks: ${listed(ignored.slice(0, SHOWN), ignored.length)}. Move them aside first.`,
            });
          }
          const paths = [
            ...changed
              .filter((f) => !isUntracked(f))
              .flatMap((f) => (f.prevPath ? [f.path, f.prevPath] : [f.path])),
            ...overwritten,
            ...intended,
          ];
          if (restore && paths.length > 0) {
            return yield* new GitRefusedError({
              reason:
                "Files changed since the hard reset. Commit, stash, or discard them first.",
            });
          }
          const snapshot =
            paths.length > 0 ? yield* snapshotPaths(worktree, paths) : null;
          // --quiet prevents huge commit subjects from tripping the stdout
          // output cap.
          yield* run(worktree, [
            "reset",
            "--hard",
            "--quiet",
            "--end-of-options",
            target,
          ]).pipe(
            Effect.mapError((error) =>
              snapshot !== null && error instanceof GitCommandError
                ? new GitCommandError({
                    subcommand: error.subcommand,
                    exitCode: error.exitCode,
                    cause: new Error(
                      `${stderrOf(error)}\nThe uncommitted changes were snapshotted first, as ${snapshot}.`,
                    ),
                  })
                : error,
            ),
          );
          if (restore) yield* restoreSnapshot(worktree, restore);
          return { previousHead, head: target, snapshot };
        }),
      );
    });

    return { resetSoft, resetHard, snapshotPaths, discard, restoreDiscard };
  });

export type GitIndexArea = Effect.Success<ReturnType<typeof makeGitIndex>>;
