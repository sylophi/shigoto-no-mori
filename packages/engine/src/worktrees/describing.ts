import { hasWorktreeData } from "@shigomori/contracts/schemas";
import { isRealBranch } from "@shigomori/contracts/schemas/project";
import * as Effect from "effect/Effect";
import * as Git from "../Git.ts";
import { branchNamedBy } from "../gitParse.ts";
import * as GitHub from "../GitHub.ts";
import * as Paths from "../Paths.ts";
import * as Registry from "../Registry.ts";
import * as WorktreeData from "../WorktreeData.ts";
import {
  DescribeRefused,
  GO_SPACE_END,
  type Located,
  MAX_DESCRIPTION,
  MAX_TITLE,
  MarkRefused,
  PullRequestHoldsDescription,
  PullRequestNeedsTitle,
  PullRequestUnchecked,
  type WorktreeIdentity,
  isShelfable,
  trimGoSpace,
} from "./documents.ts";
import type { ListingArea } from "./listing.ts";

const refuseUnshelfable = (worktree: WorktreeIdentity, on: boolean) =>
  on && !isShelfable(worktree)
    ? Effect.fail(
        new MarkRefused({
          reason: worktree.isPrimary ? "primary" : "external",
        }),
      )
    : Effect.void;

const refuse = (reason: string) => new Git.GitRefusedError({ reason });

export const makeDescribing = ({
  listing,
}: {
  readonly listing: ListingArea;
}) =>
  Effect.gen(function* () {
    const git = yield* Git.Git;
    const github = yield* GitHub.GitHub;
    const registry = yield* Registry.Registry;
    const data = yield* WorktreeData.WorktreeData;
    const paths = yield* Paths.Paths;
    const binary = paths.binaryName;
    const { primaryRefOf } = listing;
    const setShelved = Effect.fn("Worktrees.setShelved")(function* (
      worktree: WorktreeIdentity,
      on: boolean,
    ) {
      yield* refuseUnshelfable(worktree, on);
      yield* registry.setMark("shelved", worktree.id, on);
    });

    const setAutoPull = Effect.fn("Worktrees.setAutoPull")(function* (
      worktree: WorktreeIdentity,
      on: boolean,
    ) {
      yield* registry.setMark("autoPull", worktree.id, on);
    });

    const setBase = Effect.fn("Worktrees.setBase")(function* (
      located: Located,
      base: string | null,
    ) {
      const { project, worktree } = located;
      if (worktree.isPrimary) {
        return yield* refuse("The primary checkout has no base branch.");
      }
      if (worktree.detached || !isRealBranch(worktree.branch)) {
        return yield* refuse(
          "A detached HEAD has no branch to set a base for.",
        );
      }
      if (base === null) {
        return yield* git.setBranchBase(project.path, worktree.branch, null);
      }
      const [primary, refs] = yield* Effect.all(
        [primaryRefOf(project), git.branchRefs(project.path)],
        { concurrency: 2 },
      );
      const named = branchNamedBy(refs, base, primary.remotes);
      if (named === undefined) {
        return yield* refuse(`No branch ${base} here.`);
      }
      if (named === worktree.branch) {
        return yield* refuse("A branch can't be its own base.");
      }
      yield* git.setBranchBase(
        project.path,
        worktree.branch,
        named === primary.primaryBranch ? null : named,
      );
    });

    // Never treat a PR on the primary branch (e.g. from a fork) as owning the
    // worktree description.
    const owningPullRequest = Effect.fn(function* (located: Located) {
      const { project, worktree } = located;
      if (worktree.detached || !isRealBranch(worktree.branch)) {
        return { found: null };
      }
      const primary = yield* primaryRefOf(project);
      if (
        primary.remotes.length === 0 ||
        worktree.branch === primary.primaryBranch
      ) {
        return { found: null };
      }
      return yield* github.owningPullRequest(project.path, worktree.branch);
    });

    const editPullRequest = Effect.fn(function* (
      located: Located,
      pr: GitHub.OwningPullRequest,
      change: { readonly title?: string; readonly description?: string },
    ) {
      if (change.title === "") {
        return yield* new PullRequestNeedsTitle({ number: pr.number });
      }
      yield* github.run(located.project.path, [
        "pr",
        "edit",
        String(pr.number),
        // Use inline = flags so values starting with "-" are not parsed as
        // options.
        ...(change.title === undefined ? [] : [`--title=${change.title}`]),
        ...(change.description === undefined
          ? []
          : [`--body=${change.description}`]),
      ]);
      return {
        ...pr,
        ...(change.title === undefined ? {} : { title: change.title }),
        ...(change.description === undefined
          ? {}
          : { body: change.description }),
      };
    });

    const description = Effect.fn("Worktrees.description")(function* (
      located: Located,
    ) {
      if (!hasWorktreeData(located.worktree)) {
        return yield* new DescribeRefused({ reason: "external", binary });
      }
      const stored = yield* data.description(
        located.project.id,
        located.worktree.id,
      );
      const pr = yield* owningPullRequest(located);
      return {
        title: stored.title,
        description: stored.description,
        pullRequest: pr.found,
        ...(pr.unavailable === undefined
          ? {}
          : { pullRequestUnavailable: pr.unavailable }),
      };
    });

    const prepareDescribe = Effect.fn(function* (
      located: Located,
      change: { readonly title?: string; readonly description?: string },
    ) {
      if (!hasWorktreeData(located.worktree)) {
        return yield* new DescribeRefused({ reason: "external", binary });
      }
      let { title, description: text } = change;
      if (title !== undefined) {
        title = trimGoSpace(title);
        if (/[\p{Cc}]/u.test(title)) {
          return yield* new DescribeRefused({
            reason: "title-control",
            binary,
          });
        }
        if ([...title].length > MAX_TITLE) {
          return yield* new DescribeRefused({ reason: "title-length", binary });
        }
      }
      if (text !== undefined) {
        // Preserve leading indentation on the first line so markdown code
        // blocks stay valid.
        text = text.replace(/^[\r\n]+/, "").replace(GO_SPACE_END, "");
        if ([...text].length > MAX_DESCRIPTION) {
          return yield* new DescribeRefused({
            reason: "description-length",
            binary,
          });
        }
      }
      const pr = yield* owningPullRequest(located);
      // A failed lookup changes nothing: an open PR it missed would hide the
      // write.
      if (pr.uncertain) {
        return yield* new PullRequestUnchecked({
          reason: pr.unavailable ?? "gh failed",
        });
      }
      return {
        checked: {
          ...(title === undefined ? {} : { title }),
          ...(text === undefined ? {} : { description: text }),
        },
        pr,
      };
    });

    const writeOwn = Effect.fn(function* (
      located: Located,
      checked: { readonly title?: string; readonly description?: string },
      unavailable: string | undefined,
    ) {
      const described = yield* data.describe(
        located.project.id,
        located.worktree.id,
        checked,
      );
      return {
        described,
        pullRequest: null,
        ...(unavailable === undefined
          ? {}
          : { pullRequestUnavailable: unavailable }),
      };
    });

    const describe = Effect.fn("Worktrees.describe")(function* (
      located: Located,
      change: { readonly title?: string; readonly description?: string },
    ) {
      const { checked, pr } = yield* prepareDescribe(located, change);
      if (pr.found !== null) {
        return yield* new PullRequestHoldsDescription({
          number: pr.found.number,
        });
      }
      return yield* writeOwn(located, checked, pr.unavailable);
    });

    const describeOrEditPullRequest = Effect.fn(
      "Worktrees.describeOrEditPullRequest",
    )(function* (
      located: Located,
      change: { readonly title?: string; readonly description?: string },
    ) {
      const { checked, pr } = yield* prepareDescribe(located, change);
      if (pr.found !== null) {
        return {
          described: null,
          pullRequest: yield* editPullRequest(located, pr.found, checked),
        };
      }
      return yield* writeOwn(located, checked, pr.unavailable);
    });

    return {
      setShelved,
      setAutoPull,
      setBase,
      description,
      describe,
      describeOrEditPullRequest,
    };
  });

export type DescribingArea = Effect.Success<ReturnType<typeof makeDescribing>>;
