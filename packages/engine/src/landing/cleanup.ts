import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { errorDocument, messageOf } from "../errorDocument.ts";
import * as Git from "../Git.ts";
import * as GitHub from "../GitHub.ts";
import type { PullRequestSummary } from "../GitHub.ts";
import * as Paths from "../Paths.ts";
import type { RegisteredProject } from "../Registry.ts";
import * as Worktrees from "../Worktrees.ts";
import {
  type CatchUp,
  type Cleanup,
  DoneUnfinished,
  LandingRefused,
  type RemoveOptions,
  type Reporter,
  type StackCleanup,
} from "./documents.ts";
import type { PullRequestsArea } from "./pullRequests.ts";

const named = (commits: ReadonlyArray<string>) =>
  commits.length > 3
    ? `${commits.slice(0, 3).join("; ")}; and ${commits.length - 3} more`
    : commits.join("; ");

export const makeCleanup = ({
  pullRequests,
}: {
  readonly pullRequests: PullRequestsArea;
}) =>
  Effect.gen(function* () {
    const git = yield* Git.Git;
    const worktrees = yield* Worktrees.Worktrees;
    const binary = (yield* Paths.Paths).binaryName;

    const { refuse } = pullRequests;
    const github = yield* GitHub.GitHub;

    // A head this clone lacks is fetched first, and none when it still can't be
    // read.
    const commitsBeyond = (
      repo: string,
      tip: string,
      head: string,
      remote: string,
    ) =>
      Effect.gen(function* () {
        let present = yield* git.hasCommit(repo, head);
        if (!present && remote !== "") {
          // Its failure is the check below's.
          yield* git
            .run(repo, ["fetch", "--quiet", "--no-tags", remote, head], {
              deadline: "1 minute",
            })
            .pipe(Effect.ignore);
          present = yield* git.hasCommit(repo, head);
        }
        if (!present) {
          return Option.none<ReadonlyArray<string>>();
        }
        const logged = yield* git.run(repo, [
          "log",
          "--format=%h %s",
          `${head}..${tip}`,
        ]);
        return Option.some(logged.split("\n").filter((line) => line !== ""));
      });

    const deletesBranch = (
      located: Worktrees.Located,
      options: RemoveOptions,
    ) =>
      options.force
        ? Effect.succeed(false)
        : located.worktree.isPrimary
          ? Effect.succeed(!options.keepBranch)
          : worktrees.deletesBranch(located, options.keepBranch);

    // Answers the tip it checked, the only one the branch may then go from.
    const guardCommits = (
      repo: string,
      branch: string,
      number: number,
      head: string,
      remote: string,
      verb: LandingRefused["verb"],
    ) =>
      Effect.gen(function* () {
        const tip = yield* git.refTip(repo, `refs/heads/${branch}`);
        if (Option.isNone(tip)) return undefined;
        const beyond = yield* commitsBeyond(repo, tip.value, head, remote);
        if (Option.isNone(beyond)) {
          return yield* refuse(
            verb,
            "head-unread",
            [number],
            [branch, head.slice(0, 7)],
          );
        }
        if (beyond.value.length > 0) {
          return yield* refuse(
            verb,
            "unpushed",
            [beyond.value.length, number],
            [branch, named(beyond.value)],
          );
        }
        return tip.value;
      });

    // Refuses unless that checkout is on `branch`: a fast-forward merge
    // advances whatever branch is out.
    const ffPull = (worktree: string, remote: string, branch: string) =>
      Effect.gen(function* () {
        const head = (yield* git.run(worktree, [
          "symbolic-ref",
          "--short",
          "HEAD",
        ])).trim();
        if (head !== branch) {
          return yield* refuse(
            "land",
            "not-on-branch",
            [],
            [worktree, head, branch],
          );
        }
        yield* git.run(worktree, ["fetch", remote, branch]);
        // An ignored file the base now tracks stays as it is, and the
        // catch-up fails on it instead.
        yield* git.run(worktree, [
          "merge",
          "--ff-only",
          "--no-overwrite-ignore",
          "FETCH_HEAD",
        ]);
      });

    // Best-effort: never fails the land.
    const catchUpBase = (
      target: Worktrees.PrimaryTarget,
      prBase: string,
      identities: Effect.Effect<
        ReadonlyArray<Worktrees.WorktreeIdentity>,
        Git.GitError
      >,
    ) =>
      Effect.gen(function* () {
        const base = prBase === "" ? target.primaryBranch : prBase;
        if (target.remote === "") {
          return {
            catchUpSkipped: `primary ref ${target.primaryRef} has no remote`,
          };
        }
        const listed = yield* Effect.result(identities);
        if (Result.isFailure(listed)) {
          return { catchUpSkipped: messageOf(listed.failure) };
        }
        const checkout = listed.success.find(
          (id) => !id.detached && id.branch === base,
        );
        if (checkout === undefined) {
          return { catchUpSkipped: `no checkout is on ${base}` };
        }
        const pulled = yield* ffPull(checkout.path, target.remote, base).pipe(
          Effect.result,
        );
        if (Result.isFailure(pulled)) {
          return { catchUpSkipped: messageOf(pulled.failure) };
        }
        return {
          caughtUp: {
            ref: `${target.remote}/${base}`,
            name: checkout.name,
            path: checkout.path,
            isPrimary: checkout.isPrimary,
          },
        };
      });

    // The checkout frees the branch first, since a branch that is out can't
    // be deleted. The pull comes last and doesn't fail it: before the delete,
    // its failure would leave the branch for good. The branch goes only from
    // `tip`, the one the caller checked, so a commit the checkout's hooks make
    // keeps it. Without `tip` it stays.
    const execDone = (
      project: RegisteredProject,
      target: Worktrees.PrimaryTarget,
      worktree: Worktrees.WorktreeIdentity,
      tip: string | undefined,
    ) =>
      Effect.gen(function* () {
        // The checkout stays interruptible, since it runs the user's hooks.
        // git moves HEAD before post-checkout runs, so a checkout that failed
        // in its hook may have freed the branch all the same: whenever HEAD
        // is on the primary branch the delete runs.
        const deleted = yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const checkedOut = yield* Effect.exit(
              restore(
                git.checkoutBranch(
                  worktree.path,
                  target.primaryRef,
                  target.remotes,
                ),
              ),
            );
            // Read whatever the checkout said: a hook can move HEAD on,
            // and a tag can share the branch's short name.
            const freed = yield* git
              .run(worktree.path, ["symbolic-ref", "--quiet", "HEAD"])
              .pipe(
                Effect.map(
                  (out) => out.trim() === `refs/heads/${target.primaryBranch}`,
                ),
                Effect.orElseSucceed(() => false),
              );
            const removed =
              freed &&
              tip !== undefined &&
              worktree.branch !== target.primaryBranch
                ? yield* Effect.exit(
                    git
                      .deleteBranch({
                        repo: project.path,
                        name: worktree.branch,
                        at: tip,
                      })
                      .pipe(
                        Effect.as(true),
                        Effect.catchTag("BranchMovedError", () =>
                          Effect.succeed(false),
                        ),
                      ),
                  )
                : Exit.succeed(false);
            // One error, the checkout's failure first, since a report shows
            // a cause's first. An interrupt stays one.
            if (Exit.isFailure(checkedOut)) {
              if (Exit.isSuccess(removed)) {
                return yield* Effect.failCause(checkedOut.cause);
              }
              if (Cause.hasInterruptsOnly(checkedOut.cause)) {
                yield* Effect.logWarning(
                  `The branch ${worktree.branch} couldn't be deleted`,
                  removed.cause,
                );
                return yield* Effect.failCause(checkedOut.cause);
              }
              return yield* new DoneUnfinished({
                branch: worktree.branch,
                checkout: Cause.squash(checkedOut.cause),
                delete: Cause.squash(removed.cause),
              });
            }
            if (Exit.isFailure(removed)) {
              return yield* Effect.failCause(removed.cause);
            }
            return removed.value;
          }),
        );
        if (target.remote === "") return { deleted };
        const pulled = yield* ffPull(
          worktree.path,
          target.remote,
          target.primaryBranch,
        ).pipe(Effect.result);
        return Result.isFailure(pulled)
          ? { deleted, catchUpSkipped: messageOf(pulled.failure) }
          : { deleted };
      });

    const describeAfterDone = (
      project: RegisteredProject,
      worktree: Worktrees.WorktreeIdentity,
      listed: ReadonlyArray<Worktrees.WorktreeIdentity>,
    ) =>
      Effect.gen(function* () {
        const fresh = listed.find((id) => id.id === worktree.id);
        if (fresh === undefined) return yield* refuse("done", "vanished");
        return yield* worktrees.row({ project, worktree: fresh });
      });

    // The removal guards ran before the merge. `tip` is the one the commits
    // guard checked.
    const landCleanup = (
      located: Worktrees.Located,
      base: string,
      target: Result.Result<Worktrees.PrimaryTarget, LandingRefused>,
      options: RemoveOptions,
      stack: StackCleanup | undefined,
      reporter: Reporter,
      tip: string | undefined,
    ) =>
      Effect.gen(function* () {
        const { project, worktree } = located;
        if (worktree.isPrimary) {
          if (Result.isFailure(target)) return yield* target.failure;
          const { deleted, catchUpSkipped } = yield* execDone(
            project,
            target.success,
            worktree,
            // Forced, nothing was guarded, and the branch goes from where it
            // is.
            options.keepBranch
              ? undefined
              : options.force
                ? Option.getOrUndefined(
                    yield* git.refTip(
                      project.path,
                      `refs/heads/${worktree.branch}`,
                    ),
                  )
                : tip,
          );
          const listed = yield* worktrees.identities(project);
          const row = yield* describeAfterDone(project, worktree, listed);
          // A PR into another line still leaves that line's checkout behind.
          const skipped =
            catchUpSkipped === undefined ? undefined : { catchUpSkipped };
          const caught =
            base !== "" && base !== target.success.primaryBranch
              ? yield* catchUpBase(target.success, base, Effect.succeed(listed))
              : undefined;
          for (const said of [skipped, caught]) {
            if (said !== undefined && reporter.caughtUp !== undefined) {
              yield* reporter.caughtUp(said);
            }
          }
          return {
            kind: "done",
            stack,
            done: {
              worktree: row,
              deletedBranch: deleted ? worktree.branch : undefined,
              catchUpSkipped: catchUpSkipped ?? caught?.catchUpSkipped,
              caughtUp: caught?.caughtUp,
            },
          } satisfies Cleanup;
        }
        const caught: CatchUp = Result.isFailure(target)
          ? { catchUpSkipped: target.failure.message }
          : yield* catchUpBase(
              target.success,
              base,
              worktrees.identities(project),
            );
        if (reporter.caughtUp !== undefined) yield* reporter.caughtUp(caught);
        const result = yield* worktrees
          .remove(
            located,
            { ...options, preflighted: true, branchTip: tip },
            reporter,
          )
          .pipe(Effect.result);
        if (Result.isFailure(result)) {
          return {
            kind: "failed",
            stack,
            catchUp: caught,
            error: result.failure,
          } satisfies Cleanup;
        }
        return {
          kind: "removed",
          stack,
          catchUp: caught,
          removed: result.success,
        } satisfies Cleanup;
      });

    const primaryTargetOf = (
      project: RegisteredProject,
      verb: LandingRefused["verb"],
    ) =>
      worktrees.primaryTarget(project).pipe(
        Effect.filterOrFail(
          (target) => target.primaryRef !== "",
          () => refuse(verb, "no-primary", [], [project.path]),
        ),
      );

    const guardOthers = <E>(
      located: Worktrees.Located,
      chain: ReadonlyArray<PullRequestSummary>,
      others: ReadonlyArray<Worktrees.WorktreeIdentity>,
      options: RemoveOptions,
      remote: string,
      headOf: (number: number) => Effect.Effect<string, E>,
    ) =>
      Effect.gen(function* () {
        const tips = new Map<string, string>();
        for (const other of others) {
          const guarded = yield* worktrees
            .checkRemovable(
              { project: located.project, worktree: other },
              options.force,
            )
            .pipe(Effect.result);
          if (Result.isFailure(guarded)) {
            const refusal = errorDocument(guarded.failure);
            return yield* refuse(
              "land",
              "guard",
              [],
              [other.name, other.branch, refusal.error, refusal.hint ?? ""],
            );
          }
          const layer = chain.find((pr) => pr.headRefName === other.branch);
          if (
            layer !== undefined &&
            (yield* deletesBranch(
              { project: located.project, worktree: other },
              options,
            ))
          ) {
            const tip = yield* guardCommits(
              located.project.path,
              other.branch,
              layer.number,
              yield* headOf(layer.number),
              remote,
              "land",
            );
            if (tip !== undefined) tips.set(other.branch, tip);
          }
        }
        return tips;
      });

    const planStackCleanup = (
      located: Worktrees.Located,
      chain: ReadonlyArray<PullRequestSummary>,
      set: ReadonlyArray<PullRequestSummary>,
      options: RemoveOptions,
      remote: string,
      headOf: (
        number: number,
      ) => Effect.Effect<
        string,
        GitHub.GitHubCliError | GitHub.GitHubOutputError
      > = (number) => github.headOf(located.project.path, number),
    ) =>
      Effect.gen(function* () {
        const landing = new Set(
          chain
            .slice(0, -1)
            .filter(
              (layer) =>
                layer.state === "MERGED" ||
                set.some((pr) => pr.number === layer.number),
            )
            .map((layer) => layer.headRefName),
        );
        const listed = yield* worktrees.identities(located.project);
        const others = listed.filter(
          (other) =>
            landing.has(other.branch) &&
            other.id !== located.worktree.id &&
            !other.detached &&
            !other.isPrimary,
        );
        const tips = yield* guardOthers(
          located,
          chain,
          others,
          options,
          remote,
          headOf,
        );
        // The primary checkout stays, where `done` can land it back on the
        // trunk.
        const primary = located.worktree.isPrimary
          ? undefined
          : listed.find(
              (other) => other.isPrimary && landing.has(other.branch),
            );
        return { landing, others, primary, tips };
      });

    // The catch-up targets the branch the stack landed on, the bottom's base.
    const execStackCleanup = (
      located: Worktrees.Located,
      pr: PullRequestSummary,
      ownLanded: boolean,
      chain: ReadonlyArray<PullRequestSummary>,
      plan: Effect.Success<ReturnType<typeof planStackCleanup>>,
      target: Worktrees.PrimaryTarget,
      options: RemoveOptions,
      reporter: Reporter,
      tip: string | undefined,
    ) =>
      Effect.gen(function* () {
        const landed = chain.filter(
          (layer) =>
            plan.landing.has(layer.headRefName) ||
            (ownLanded && layer.number === pr.number),
        );
        const removed: Worktrees.Removed[] = [];
        const stack = { landed, removed };
        const base = (chain[0] as PullRequestSummary).baseRefName;
        if (plan.primary !== undefined && reporter.note !== undefined) {
          yield* reporter.note(
            `the primary checkout is on landed branch ${plan.primary.branch}. \`${binary} done\` lands it back on ${base}`,
          );
        }
        for (const other of plan.others) {
          const result = yield* worktrees
            .remove(
              { project: located.project, worktree: other },
              {
                ...options,
                preflighted: true,
                branchTip: plan.tips.get(other.branch),
              },
              reporter,
            )
            .pipe(Effect.result);
          if (Result.isFailure(result)) {
            return {
              kind: "failed",
              stack,
              catchUp: undefined,
              error: result.failure,
            } satisfies Cleanup;
          }
          removed.push(result.success);
          if (reporter.removedOther !== undefined) {
            yield* reporter.removedOther(result.success);
          }
        }
        return yield* landCleanup(
          located,
          base,
          Result.succeed(target),
          options,
          stack,
          reporter,
          tip,
        );
      });

    return {
      deletesBranch,
      guardCommits,
      commitsBeyond,
      execDone,
      describeAfterDone,
      landCleanup,
      primaryTargetOf,
      guardOthers,
      planStackCleanup,
      execStackCleanup,
    };
  });

export type CleanupArea = Effect.Success<ReturnType<typeof makeCleanup>>;
