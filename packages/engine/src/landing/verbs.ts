import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Git from "../Git.ts";
import * as GitHub from "../GitHub.ts";
import { isRealBranch } from "@shigomori/contracts/schemas/project";
import type { MergeMethod } from "@shigomori/contracts/schemas/pullRequest";
import type { PullRequestSummary } from "../GitHub.ts";
import type { RegisteredProject } from "../Registry.ts";
import * as Worktrees from "../Worktrees.ts";
import {
  type BranchPullRequest,
  type Done,
  type Landed,
  LandingRefused,
  MERGE_FIELDS,
  type Merged,
  MergeUnverified,
  type RemoveOptions,
  type Reporter,
} from "./documents.ts";
import type { PullRequestsArea } from "./pullRequests.ts";
import type { StacksArea } from "./stacks.ts";
import type { CleanupArea } from "./cleanup.ts";

export type StackRemoval = {
  // In removal order: the other landed layers' worktrees, then this one.
  readonly worktrees: ReadonlyArray<Worktrees.WorktreeIdentity>;
  readonly located: Worktrees.Located;
  readonly pr: PullRequestSummary;
  readonly chain: ReadonlyArray<PullRequestSummary>;
  readonly plan: Effect.Success<ReturnType<CleanupArea["planStackCleanup"]>>;
  readonly target: Worktrees.PrimaryTarget;
  readonly options: RemoveOptions;
  readonly headOf: (
    number: number,
  ) => Effect.Effect<string, GitHub.GitHubCliError | GitHub.GitHubOutputError>;
};

export const makeVerbs = ({
  pullRequests,
  stacks,
  cleanup,
}: {
  readonly pullRequests: PullRequestsArea;
  readonly stacks: StacksArea;
  readonly cleanup: CleanupArea;
}) =>
  Effect.gen(function* () {
    const git = yield* Git.Git;
    const github = yield* GitHub.GitHub;
    const worktrees = yield* Worktrees.Worktrees;
    const {
      refuse,
      resolveMethod,
      persistMethod,
      awaitMerge,
      execMerge,
      mergeTarget,
    } = pullRequests;
    const { lookupStack, stackChain, stackMergeSet, mergeStackSet } = stacks;
    const {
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
    } = cleanup;
    const branchOf = (
      located: Worktrees.Located,
      verb: LandingRefused["verb"],
    ) =>
      located.worktree.detached || !isRealBranch(located.worktree.branch)
        ? Effect.fail(refuse(verb, "no-branch"))
        : Effect.succeed(located.worktree.branch);

    const pullRequest = Effect.fn("Landing.pullRequest")(function* (
      located: Worktrees.Located,
    ) {
      const branch = yield* branchOf(located, "pr");
      const found = yield* github.find(located.project.path, branch);
      if (Option.isNone(found)) {
        return yield* refuse("pr", "no-pull-request", [], [branch]);
      }
      return { pr: found.value, branch } satisfies BranchPullRequest;
    });

    const mergeStack = (
      project: RegisteredProject,
      number: number,
      flag: MergeMethod | undefined,
      known: ReadonlyArray<MergeMethod> | undefined,
      reporter: Reporter,
    ) =>
      Effect.gen(function* () {
        const [lookups, allowed] = yield* Effect.all(
          [
            lookupStack(
              primaryTargetOf(project, "merge"),
              project,
              number,
              true,
            ),
            known === undefined
              ? Effect.map(github.mergeSettings(project.path), (s) => s.allowed)
              : Effect.succeed(known),
          ],
          { concurrency: 2 },
        );
        const method = yield* resolveMethod(project, flag, allowed, "merge");
        const chain = yield* stackChain(project, number, lookups, "merge");
        const set = yield* stackMergeSet(chain, "merge");
        const queued = yield* mergeStackSet(
          project,
          number,
          method,
          lookups,
          chain,
          set,
          "merge",
          reporter,
        );
        yield* persistMethod(project, method);
        // A stack a merge queue took is still open.
        return {
          kind: "stack",
          method,
          outcome: queued ? "queued" : "merged",
        } satisfies Merged;
      });

    const merge = Effect.fn("Landing.merge")(function* (
      target:
        | { readonly located: Worktrees.Located }
        | { readonly project: RegisteredProject; readonly number: number },
      options: {
        readonly method?: MergeMethod | undefined;
        readonly stack: boolean;
      },
      reporter: Reporter,
    ) {
      if ("number" in target) {
        const { project, number } = target;
        if (options.stack) {
          return yield* mergeStack(
            project,
            number,
            options.method,
            undefined,
            reporter,
          );
        }
        const [found, settings] = yield* mergeTarget(
          project.path,
          github.findByNumber(project.path, number, MERGE_FIELDS),
        );
        if (Option.isNone(found)) {
          return yield* refuse("merge", "no-such-number", [number]);
        }
        const pr = found.value;
        const foreignFork =
          pr.isCrossRepository === true &&
          (yield* github.checkedOutPullRequest(
            project.path,
            pr.headRefName,
          )) !== number;
        if (foreignFork) {
          return yield* refuse("merge", "fork", [number]);
        }
        if (pr.state !== "OPEN") {
          return yield* refuse(
            "merge",
            "not-open",
            [number],
            ["", pr.state.toLowerCase()],
          );
        }
        const outcome = yield* execMerge(
          project,
          pr,
          options.method,
          settings,
          "merge",
          reporter,
        );
        if (reporter.outcome !== undefined) {
          yield* reporter.outcome(pr, outcome);
        }
        return { kind: "number", number, ...outcome } satisfies Merged;
      }
      const { located } = target;
      const branch = yield* branchOf(located, "merge");
      const [found, settings] = yield* mergeTarget(
        located.project.path,
        github.find(located.project.path, branch, MERGE_FIELDS),
      );
      if (Option.isNone(found)) {
        return yield* refuse("merge", "no-pull-request", [], [branch]);
      }
      const pr = found.value;
      if (pr.state !== "OPEN") {
        return yield* refuse(
          "merge",
          "not-open",
          [pr.number],
          [branch, pr.state.toLowerCase()],
        );
      }
      if (options.stack) {
        return yield* mergeStack(
          located.project,
          pr.number,
          options.method,
          settings.allowed,
          reporter,
        );
      }
      const outcome = yield* execMerge(
        located.project,
        pr,
        options.method,
        settings,
        "merge",
        reporter,
      );
      yield* awaitMerge(located.project.path, pr, outcome, "merge", reporter);
      return {
        kind: "branch",
        pr,
        branch,
        ...outcome,
        outcome: "merged",
      } satisfies Merged;
    });

    const land = Effect.fn("Landing.land")(function* (
      located: Worktrees.Located,
      options: RemoveOptions & {
        readonly method?: MergeMethod | undefined;
        readonly stack: boolean;
      },
      reporter: Reporter,
    ) {
      const { project, worktree } = located;
      const branch = yield* branchOf(located, "land");
      // The removal guards before the remote is touched: uncommitted work
      // wouldn't be in the PR being merged.
      if (!worktree.isPrimary) {
        yield* worktrees.checkRemovable(located, options.force);
      }
      // Its failure only skips a plain land's guard and cleanup. A stack land
      // reports it after the PR's own refusals.
      const [[found, settings], target] = yield* Effect.all(
        [
          mergeTarget(
            project.path,
            github.find(project.path, branch, MERGE_FIELDS),
          ),
          primaryTargetOf(project, "land").pipe(Effect.result),
        ],
        { concurrency: 2 },
      );
      if (Option.isNone(found)) {
        return yield* refuse("land", "no-pull-request", [], [branch]);
      }
      const pr = found.value;
      if (pr.state !== "OPEN" && pr.state !== "MERGED") {
        return yield* refuse(
          "land",
          "not-open",
          [pr.number],
          [branch, pr.state.toLowerCase(), worktree.name],
        );
      }
      // The branch goes with the land (unless kept): it may hold commits
      // the PR never had, made after its last push, or under a name an
      // older PR merged with.
      const remote = Result.isSuccess(target) ? target.success.remote : "";
      const guarded = yield* deletesBranch(located, options);
      const guardBranch = (verb: "land" | "rm", knownHead?: string) =>
        Effect.gen(function* () {
          if (!guarded) return undefined;
          const head =
            knownHead || (yield* github.headOf(project.path, pr.number));
          return yield* guardCommits(
            project.path,
            branch,
            pr.number,
            head,
            remote,
            verb,
          );
        });
      let tip = yield* guardBranch("land", pr.headRefOid);
      // A merge can wait minutes on GitHub, leaving time for new work in the
      // worktrees, so the guards run again on the heads the PRs merged with.
      const guardAfterMerge = Effect.gen(function* () {
        if (!worktree.isPrimary) {
          yield* worktrees.checkRemovable(located, options.force);
        }
        tip = yield* guardBranch("rm");
      });
      if (options.stack) {
        const lookups = yield* lookupStack(
          Effect.fromResult(target),
          project,
          pr.number,
          pr.state === "OPEN",
        );
        const chain = yield* stackChain(project, pr.number, lookups, "land");
        let set: ReadonlyArray<PullRequestSummary> = [];
        let method: MergeMethod | undefined;
        if (pr.state === "OPEN") {
          set = yield* stackMergeSet(chain, "land");
          method = yield* resolveMethod(
            project,
            options.method,
            settings.allowed,
            "land",
          );
        }
        const planCleanup = planStackCleanup(
          located,
          chain,
          set,
          options,
          lookups.target.remote,
        );
        let plan = yield* planCleanup;
        if (method !== undefined) {
          const queued = yield* mergeStackSet(
            project,
            pr.number,
            method,
            lookups,
            chain,
            set,
            "land",
            reporter,
          );
          yield* persistMethod(project, method);
          if (queued) {
            return { kind: "queued", pr, branch, method } satisfies Landed;
          }
          yield* guardAfterMerge;
          plan = yield* planCleanup;
        } else if (reporter.landing !== undefined) {
          yield* reporter.landing(pr, undefined);
        }
        return {
          kind: "cleaned",
          pr,
          branch,
          method,
          cleanup: yield* execStackCleanup(
            located,
            pr,
            true,
            chain,
            plan,
            lookups.target,
            options,
            reporter,
            tip,
          ),
        } satisfies Landed;
      }

      let method: MergeMethod | undefined;
      if (pr.state === "OPEN") {
        // A PR on another open PR, merged alone, would fold into the layer
        // below, and land would then remove the worktree as if it landed.
        if (
          Result.isSuccess(target) &&
          pr.baseRefName !== "" &&
          pr.baseRefName !== target.success.primaryBranch
        ) {
          const below = yield* github.find(project.path, pr.baseRefName);
          if (Option.isSome(below) && below.value.state === "OPEN") {
            return yield* refuse(
              "land",
              "stacked",
              [pr.number, below.value.number],
              [branch, below.value.headRefName, worktree.name],
            );
          }
        }
        const outcome = yield* execMerge(
          project,
          pr,
          options.method,
          settings,
          "land",
          reporter,
        );
        yield* awaitMerge(project.path, pr, outcome, "land", reporter);
        yield* guardAfterMerge;
        method = outcome.method;
      }
      if (reporter.landing !== undefined) yield* reporter.landing(pr, method);
      return {
        kind: "cleaned",
        pr,
        branch,
        method,
        cleanup: yield* landCleanup(
          located,
          pr.baseRefName,
          target,
          options,
          undefined,
          reporter,
          tip,
        ),
      } satisfies Landed;
    });

    // The PR heads are read once, for the plan, and kept for the removal's
    // checks again.
    const guardOwnCommits = (
      located: Worktrees.Located,
      pr: PullRequestSummary,
      options: RemoveOptions,
      remote: string,
      headOf: (number: number) => ReturnType<typeof github.headOf>,
    ) =>
      Effect.gen(function* () {
        if (!(yield* deletesBranch(located, options))) return undefined;
        return yield* guardCommits(
          located.project.path,
          located.worktree.branch,
          pr.number,
          yield* headOf(pr.number),
          remote,
          "rm",
        );
      });

    const planRemoveStack = Effect.fn("Landing.planRemoveStack")(function* (
      located: Worktrees.Located,
      options: RemoveOptions,
    ) {
      const { project } = located;
      const branch = yield* branchOf(located, "rm");
      yield* worktrees.checkRemovable(located, options.force);
      const found = yield* github.find(project.path, branch);
      if (Option.isNone(found)) {
        return yield* refuse("rm", "no-pull-request", [], [branch]);
      }
      const pr = found.value;
      if (pr.state === "OPEN") {
        return yield* refuse("rm", "stack-still-open", [pr.number], [branch]);
      }
      const lookups = yield* lookupStack(
        primaryTargetOf(project, "rm"),
        project,
        pr.number,
        false,
      );
      const chain = yield* stackChain(project, pr.number, lookups, "rm");
      const heads = new Map<number, string>();
      const headOf = (number: number) =>
        Effect.suspend(() => {
          const known = heads.get(number);
          return known === undefined
            ? github
                .headOf(project.path, number)
                .pipe(
                  Effect.tap((head) =>
                    Effect.sync(() => heads.set(number, head)),
                  ),
                )
            : Effect.succeed(known);
        });
      yield* guardOwnCommits(
        located,
        pr,
        options,
        lookups.target.remote,
        headOf,
      );
      const plan = yield* planStackCleanup(
        located,
        chain,
        [],
        options,
        lookups.target.remote,
        headOf,
      );
      return {
        worktrees: [...plan.others, located.worktree],
        located,
        pr,
        chain,
        plan,
        target: lookups.target,
        options,
        headOf,
      } satisfies StackRemoval;
    });

    const removeStack = Effect.fn("Landing.removeStack")(function* (
      removal: StackRemoval,
      reporter: Reporter,
    ) {
      // Checked again inside the caller's hold on the worktrees, since the
      // removals below skip the dirty check.
      const { located, chain, plan, target, options } = removal;
      yield* worktrees.checkRemovable(located, options.force);
      const tip = yield* guardOwnCommits(
        located,
        removal.pr,
        options,
        target.remote,
        removal.headOf,
      );
      const tips = yield* guardOthers(
        located,
        chain,
        plan.others,
        options,
        target.remote,
        removal.headOf,
      );
      return yield* execStackCleanup(
        located,
        removal.pr,
        removal.pr.state === "MERGED",
        chain,
        { ...plan, tips },
        target,
        options,
        reporter,
        tip,
      );
    });

    const done = Effect.fn("Landing.done")(function* (
      located: Worktrees.Located,
      options: { readonly force: boolean },
    ) {
      const { project, worktree } = located;
      const branch = yield* branchOf(located, "done");
      const target = yield* primaryTargetOf(project, "done");
      // The checks and the delete read one tip, so a commit made after it
      // keeps the branch. In full, since git reads a bare name as a tag first.
      const tip =
        branch === target.primaryBranch
          ? undefined
          : Option.getOrUndefined(
              yield* git.refTip(project.path, `refs/heads/${branch}`),
            );
      // The delete needs proof the branch is merged. A squash merge leaves
      // no ancestry, and the branch may have moved on since or reuse an
      // older PR's name.
      if (
        tip !== undefined &&
        !options.force &&
        !(yield* git
          .isAncestor(project.path, tip, target.primaryFullRef)
          .pipe(Effect.orElseSucceed(() => false)))
      ) {
        const heads = yield* github
          .mergedHeads(project.path, branch)
          .pipe(
            Effect.mapError((cause) => new MergeUnverified({ branch, cause })),
          );
        if (heads.length === 0) {
          return yield* refuse(
            "done",
            "not-merged",
            [],
            [branch, target.primaryRef],
          );
        }
        let held = false;
        for (const { head } of heads) {
          const beyond = yield* commitsBeyond(
            project.path,
            tip,
            head,
            target.remote,
          );
          if (Option.isSome(beyond) && beyond.value.length === 0) held = true;
          if (held) break;
        }
        if (!held) {
          // The newest merged PR's verdict says what is missing.
          const [newest] = heads;
          if (newest !== undefined) {
            yield* guardCommits(
              project.path,
              branch,
              newest.number,
              newest.head,
              target.remote,
              "done",
            );
          }
        }
      }
      const { deleted, catchUpSkipped } = yield* execDone(
        project,
        target,
        worktree,
        tip,
      );
      const row = yield* describeAfterDone(
        project,
        worktree,
        yield* worktrees.identities(project),
      );
      return {
        worktree: row,
        deletedBranch: deleted ? branch : undefined,
        catchUpSkipped,
      } satisfies Done;
    });

    return { pullRequest, merge, land, planRemoveStack, removeStack, done };
  });
