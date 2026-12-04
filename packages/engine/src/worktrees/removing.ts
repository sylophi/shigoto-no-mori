import { lifecycleCommand } from "@shigomori/contracts/lifecycleScripts";
import type { LifecycleSlot } from "@shigomori/contracts/schemas/scripts";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import { movedSourceChange } from "@shigomori/contracts/movedSource";
import type { ExpectedHead, MovedSource } from "@shigomori/contracts/schemas";
import { isRealBranch } from "@shigomori/contracts/schemas/project";
import * as Config from "../Config.ts";
import * as Dirty from "../Dirty.ts";
import * as Git from "../Git.ts";
import { releaseHolders } from "../Holders.ts";
import {
  type DeleteEnd,
  MirrorsOnDelete,
  type Stopped,
} from "../MirrorsOnDelete.ts";
import { removeEmptyFolder } from "../entries.ts";
import * as Paths from "../Paths.ts";
import { byFamily } from "../platform.ts";
import { isNotFound } from "../platformErrors.ts";
import { ownedLevels } from "../worktreeLayout.ts";
import {
  CleanupFailed,
  DirtyWorktree,
  type Located,
  OrphanedWorktree,
  type Reporter,
  type WorktreeIdentity,
  WorktreeRefused,
} from "./documents.ts";
import type { ListingArea } from "./listing.ts";
import type { CreatingArea } from "./creating.ts";
import type { KeptArea } from "./kept.ts";

const notPrimary = (worktree: WorktreeIdentity) =>
  worktree.isPrimary
    ? Effect.fail(
        new WorktreeRefused({
          reason: "remove-primary",
          subject: worktree.path,
        }),
      )
    : Effect.void;

const stopMirrors = (projectId: string, worktree: WorktreeIdentity) =>
  Effect.flatMap(
    Effect.serviceOption(MirrorsOnDelete),
    (mirrors): Effect.Effect<Stopped, WorktreeRefused> =>
      Option.isNone(mirrors)
        ? Effect.succeed(() => Effect.void)
        : mirrors.value.stop({ projectId, worktreeId: worktree.id }).pipe(
            Effect.mapError(
              (cause) =>
                new WorktreeRefused({
                  reason: "mirror-not-stopped",
                  subject: worktree.path,
                  cause,
                }),
            ),
          ),
  );

export const makeRemoving = ({
  listing,
  creating,
  kept,
}: {
  readonly listing: ListingArea;
  readonly creating: CreatingArea;
  readonly kept: KeptArea;
}) =>
  Effect.gen(function* () {
    const git = yield* Git.Git;
    const dirty = yield* Dirty.Dirty;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const config = yield* Config.Config;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const paths = yield* Paths.Paths;
    const { projectSettings, primaryRefOf } = listing;
    const { scriptContextOf, runScript, portPoolActive } = creating;

    const requireClean = (
      worktree: WorktreeIdentity,
      force: boolean,
      verb: string,
      destroys: string,
    ) =>
      force
        ? Effect.void
        : git.changedCount(worktree.path).pipe(
            Effect.mapError(
              (cause) =>
                new DirtyWorktree({
                  reason: "unreadable",
                  count: 0,
                  verb,
                  destroys,
                  cause:
                    cause instanceof Git.GitCommandError
                      ? new Error(Git.stderrOf(cause))
                      : cause,
                }),
            ),
            Effect.flatMap((count) =>
              count === 0
                ? Effect.void
                : Effect.fail(
                    new DirtyWorktree({
                      reason: "uncommitted",
                      count,
                      verb,
                      destroys,
                    }),
                  ),
            ),
          );

    const gone = (dir: string) =>
      fs.stat(dir).pipe(
        Effect.as(false),
        Effect.catchIf(isNotFound, () => Effect.succeed(true)),
        Effect.orElseSucceed(() => false),
      );

    // Retry while watchers refill the folder or Windows AV/indexer holds a
    // handle.
    const wipe = (dir: string) =>
      fs.remove(dir, { recursive: true, force: true }).pipe(
        Effect.retry({
          while: (error) =>
            Predicate.hasProperty(error.cause, "code") &&
            byFamily({
              posix: ["ENOTEMPTY"],
              windows: ["ENOTEMPTY", "EBUSY", "EPERM"],
            }).includes(String(error.cause.code)),
          schedule: Schedule.spaced("250 millis").pipe(
            Schedule.upTo({ times: 20 }),
          ),
        }),
      );

    // git drops its admin entry even if directory removal fails. Wipe the
    // leftover only when git removed the admin dir.
    const removeCheckout = (
      repo: string,
      worktreePath: string,
      force: boolean,
    ) =>
      Effect.gen(function* () {
        const admin = yield* git.adminDirOf(worktreePath);
        const removed = yield* git
          .removeWorktree({ repo, path: worktreePath, force })
          .pipe(Effect.result);
        if (Result.isSuccess(removed)) return;
        if (Option.isNone(admin) || !(yield* gone(admin.value))) {
          return yield* removed.failure;
        }
        yield* wipe(worktreePath).pipe(
          Effect.mapError(
            (error) =>
              new OrphanedWorktree({
                path: worktreePath,
                git:
                  removed.failure instanceof Git.GitCommandError
                    ? Git.stderrOf(removed.failure)
                    : removed.failure.message,
                wipe: error.message,
              }),
          ),
        );
      });

    // Detects a worktree whose git remove was killed mid-delete (folder remains
    // without .git), which git refuses to remove.
    const halfRemoved = Effect.fnUntraced(function* (
      worktree: WorktreeIdentity,
    ) {
      if (worktree.isExternal || worktree.locked) return false;
      const there = yield* fs
        .exists(worktree.path)
        .pipe(Effect.orElseSucceed(() => false));
      return there && (yield* gone(path.join(worktree.path, ".git")));
    });

    const finishCheckout = (repo: string, worktreePath: string) =>
      wipe(worktreePath).pipe(
        Effect.andThen(
          git.removeWorktree({ repo, path: worktreePath, force: false }),
        ),
      );

    const pruneEmptyParents = (worktreePath: string, projectPath: string) =>
      Effect.gen(function* () {
        const parent = path.dirname(worktreePath);
        const place = {
          dataDir: paths.dataDir,
          canonicalDataDirName: paths.dataDirName,
        };
        // Compare both written and resolved paths because git resolves symlinks
        // in worktree paths.
        const real = (at: string) =>
          fs.realPath(at).pipe(Effect.orElseSucceed(() => at));
        const projects = [projectPath, yield* real(projectPath)];
        const dataDirs = [place.dataDir, yield* real(place.dataDir)];
        const levels = Math.max(
          ...projects.flatMap((project) =>
            dataDirs.map((dataDir) =>
              ownedLevels(parent, project, { ...place, dataDir }),
            ),
          ),
        );
        let dir = parent;
        for (let level = 0; level < levels; level++) {
          if (!(yield* removeEmptyFolder(spawner, dir))) return;
          dir = path.dirname(dir);
        }
      }).pipe(Effect.ignore);

    const removable = Effect.fnUntraced(function* (
      worktree: WorktreeIdentity,
      force: boolean,
    ) {
      yield* notPrimary(worktree);
      // A .git deleted by mistake looks the same, so this needs force.
      if (!force && (yield* halfRemoved(worktree))) {
        return yield* new DirtyWorktree({
          reason: "half-removed",
          count: 0,
          verb: "remove",
          destroys: "",
        });
      }
      yield* requireClean(worktree, force, "remove", "");
    });

    const checkRemovable = Effect.fn("Worktrees.checkRemovable")(function* (
      located: Located,
      force: boolean,
    ) {
      yield* removable(located.worktree, force);
    });

    const deletesBranch = Effect.fn("Worktrees.deletesBranch")(function* (
      { project, worktree }: Located,
      keepBranch: boolean,
    ) {
      if (
        keepBranch ||
        worktree.isExternal ||
        worktree.detached ||
        !isRealBranch(worktree.branch) ||
        !(yield* config.device("deleteBranchOnRemove"))
      ) {
        return false;
      }
      return worktree.branch !== (yield* primaryRefOf(project)).primaryBranch;
    });

    const head = Effect.fn("Worktrees.head")(function* ({
      project,
      worktree,
    }: Located) {
      const ref = yield* git
        .run(worktree.path, ["symbolic-ref", "--quiet", "HEAD"])
        .pipe(
          Effect.map((out) => out.trim()),
          Effect.orElseSucceed(() => null),
        );
      if (ref !== `refs/heads/${worktree.branch}`) return undefined;
      const tip = yield* git.refTip(project.path, ref);
      return Option.isSome(tip)
        ? { branch: worktree.branch, tip: tip.value }
        : undefined;
    });

    const refuseChangedSince = Effect.fn("Worktrees.refuseChangedSince")(
      function* (located: Located, expect: MovedSource) {
        const { project, worktree } = located;
        const change = yield* Effect.gen(function* () {
          const now = yield* head(located);
          if (now?.branch !== expect.branch) return "moved" as const;
          const fresh = yield* dirty.capture({
            projectPath: project.path,
            worktreePath: worktree.path,
            worktreeId: worktree.id,
          });
          return movedSourceChange(expect, {
            tip: now.tip,
            ...(fresh.captured
              ? { captureTree: yield* git.treeOf(project.path, fresh.commit) }
              : {}),
          });
        }).pipe(
          Effect.catchTags({
            NoHead: () => Effect.succeed("unread" as const),
            CaptureFailed: () => Effect.succeed("unread" as const),
          }),
        );
        if (change !== undefined) {
          return yield* new WorktreeRefused({
            reason: "changed-since-move",
            subject: worktree.path,
          });
        }
      },
    );

    const refuseHeadMoved = Effect.fn("Worktrees.refuseHeadMoved")(function* (
      located: Located,
      expect: ExpectedHead,
    ) {
      const now = yield* head(located);
      if (now?.branch !== expect.branch || now.tip !== expect.tip) {
        return yield* new WorktreeRefused({
          reason: "changed-since-stop",
          subject: located.worktree.path,
        });
      }
    });

    const remove = Effect.fn("Worktrees.remove")(function* (
      located: Located,
      options: {
        readonly force: boolean;
        readonly keepBranch: boolean;
        readonly skipCleanup: boolean;
        readonly preflighted?: boolean;
        readonly cleanupWithin?: Duration.Input;
        readonly expect?: MovedSource;
        readonly expectHead?: ExpectedHead;
        readonly branchTip?: string | undefined;
      },
      reporter: Reporter,
    ) {
      const { project, worktree } = located;
      yield* options.preflighted
        ? notPrimary(worktree)
        : removable(worktree, options.force);
      const half = yield* halfRemoved(worktree);
      const deletingBranch = yield* deletesBranch(located, options.keepBranch);
      // Stop mirrors before cleanup so teardown writes do not sync to the
      // remote device.
      let end: DeleteEnd = "short";
      yield* Effect.acquireRelease(
        stopMirrors(project.id, worktree),
        (stopped) => Effect.suspend(() => stopped(end)),
      );
      // Skip cleanup for external worktrees since setup never ran.
      let cleanupRan = false;
      if (!worktree.isExternal && !options.skipCleanup && !half) {
        const { settings } = yield* projectSettings(project);
        const teardown = lifecycleCommand(
          { kind: "teardown" },
          settings,
          worktree.path,
        );
        const pool = yield* portPoolActive(worktree);
        if (pool || teardown !== "") {
          const context = yield* scriptContextOf(project, worktree);
          const cleanup = (
            phase: CleanupFailed["phase"],
            command: string,
            slot: LifecycleSlot,
          ) => {
            let started = "";
            const watched: Reporter = {
              ...reporter,
              report: (event) => {
                if (event.event === "script" && event.kind === "started") {
                  started = event.runId;
                }
                return reporter.report(event);
              },
            };
            return runScript(context, watched, command, slot).pipe(
              Effect.flatMap(({ code, runId }) =>
                code === 0
                  ? Effect.void
                  : Effect.fail(
                      new CleanupFailed({ phase, exitCode: code, runId }),
                    ),
              ),
              (run) =>
                options.cleanupWithin === undefined
                  ? run
                  : run.pipe(
                      Effect.timeoutOrElse({
                        duration: options.cleanupWithin,
                        orElse: () =>
                          Effect.fail(
                            new CleanupFailed({
                              phase,
                              exitCode: null,
                              runId: started,
                            }),
                          ),
                      }),
                    ),
            );
          };
          cleanupRan = true;
          if (pool) {
            const slot = { kind: "portPool", phase: "release" } as const;
            yield* cleanup(
              "portPoolRelease",
              lifecycleCommand(slot, settings, worktree.path),
              slot,
            );
          }
          if (teardown !== "") {
            yield* cleanup("teardown", teardown, { kind: "teardown" });
          }
        }
      }
      // Re-check after cleanup because scripts or editors may have modified the
      // worktree.
      if (options.expect !== undefined) {
        yield* refuseChangedSince(located, options.expect);
      }
      if (options.expectHead !== undefined) {
        yield* refuseHeadMoved(located, options.expectHead);
      }
      // Uninterruptible, so once git's side is done the kept rows (a later
      // worktree at this path would take them over) and the branch go too.
      const removed = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          yield* releaseHolders({
            projectId: project.id,
            worktreeId: worktree.id,
          });
          end = "kept";
          const checkout: Effect.Effect<
            void,
            Git.GitError | OrphanedWorktree | PlatformError.PlatformError
          > = half
            ? finishCheckout(project.path, worktree.path)
            : removeCheckout(project.path, worktree.path, options.force);
          const outcome = yield* Effect.result(checkout);
          if (
            Result.isFailure(outcome) &&
            !(outcome.failure instanceof OrphanedWorktree)
          ) {
            return outcome;
          }
          end = "gone";
          yield* kept.forget(project, worktree.id);
          if (!worktree.isExternal) {
            yield* pruneEmptyParents(worktree.path, project.path);
          }
          if (deletingBranch) {
            // Skip deleting the branch if new commits landed while the worktree
            // was being removed.
            const held =
              options.branchTip ??
              options.expectHead?.tip ??
              options.expect?.branchTip;
            yield* Effect.gen(function* () {
              const at =
                held ??
                Option.getOrUndefined(
                  yield* git.refTip(
                    project.path,
                    `refs/heads/${worktree.branch}`,
                  ),
                );
              if (at === undefined) return;
              yield* git.deleteBranch({
                repo: project.path,
                name: worktree.branch,
                at,
              });
            }).pipe(Effect.ignore);
          }
          return outcome;
        }),
      );
      if (Result.isFailure(removed)) {
        const failure = removed.failure;
        if (
          !options.force &&
          failure instanceof Git.GitCommandError &&
          Git.stderrOf(failure).includes("contains modified or untracked files")
        ) {
          return yield* new WorktreeRefused({
            reason: cleanupRan
              ? "changed-during-cleanup"
              : "uncommitted-at-remove",
            subject: worktree.path,
          });
        }
        return yield* failure;
      }
      return {
        id: worktree.id,
        name: worktree.name,
        branch: worktree.branch,
        path: worktree.path,
        projectName: project.name,
      };
    }, Effect.scoped);
    return {
      requireClean,
      wipe,
      removeCheckout,
      pruneEmptyParents,
      checkRemovable,
      deletesBranch,
      refuseChangedSince,
      head,
      refuseHeadMoved,
      remove,
    };
  });

export type RemovingArea = Effect.Success<ReturnType<typeof makeRemoving>>;
