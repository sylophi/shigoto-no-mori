import { MIRROR_IGNORES_LIMIT } from "@shigomori/contracts/mirrorIgnores";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import {
  anchorRule,
  escapeGitignorePattern,
  ignoreRulesOf,
  parseBranchBases,
  parseBranchList,
  parseBranchRefs,
  parseConfiguredRemoteEntries,
  parseRemoteEntries,
  pickDefaultRef,
  shortRefName,
  splitRemoteRef,
  splitZ,
} from "../gitParse.ts";
import { isNotFound } from "../platformErrors.ts";
import {
  BranchMovedError,
  BranchNotMergedError,
  GitRefusedError,
  stderrOf,
} from "./documents.ts";
import type { RunningArea } from "./running.ts";
import type { WorktreeVerbsArea } from "./worktreeVerbs.ts";

// Where `gh pr create` reads a branch's default base from too, and which
// `git branch -m` and `-D` carry along.
const baseKey = (branch: string) => `branch.${branch}.gh-merge-base`;

export const makeBranches = ({
  running,
  worktreeVerbs,
}: {
  readonly running: RunningArea;
  readonly worktreeVerbs: WorktreeVerbsArea;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { run, gitPath } = running;
    const {
      listRemotes,
      localBranchExists,
      remoteRefExists,
      resolveCheckoutRef,
    } = worktreeVerbs;
    const branchRefs = Effect.fn("Git.branchRefs")(function* (repo: string) {
      return parseBranchRefs(
        yield* run(repo, [
          "for-each-ref",
          "--format=%(refname) %(symref)",
          "refs/heads",
          "refs/remotes",
        ]),
      );
    });

    const listRemoteEntries = Effect.fn("Git.listRemoteEntries")(function* (
      repo: string,
    ) {
      return yield* run(repo, ["remote", "-v"]).pipe(
        Effect.map(parseRemoteEntries),
        Effect.orElseSucceed(() => []),
      );
    });

    const listConfiguredRemoteEntries = Effect.fn(
      "Git.listConfiguredRemoteEntries",
    )(function* (repo: string) {
      return yield* run(
        repo,
        ["config", "--get-regexp", "^remote\\..*\\.(url|pushurl)$"],
        { okExitCodes: [1] },
      ).pipe(
        Effect.map(parseConfiguredRemoteEntries),
        Effect.orElseSucceed(() => []),
      );
    });

    const listBranches = Effect.fn("Git.listBranches")(function* (
      repo: string,
    ) {
      return parseBranchList(
        yield* run(repo, [
          "for-each-ref",
          "--format=%(refname)\t%(refname:short)\t%(symref)",
          "refs/heads/",
          "refs/remotes/",
        ]),
      );
    });

    const appendExcludes = Effect.fn("Git.appendExcludes")(
      function* (repo: string, paths: ReadonlyArray<string>) {
        if (paths.length === 0) return;
        const excludeFile = yield* gitPath(repo, "info/exclude");
        // Only a file that isn't there yet reads as empty: rewriting one
        // that couldn't be read would lose the user's lines.
        const existing = yield* fs
          .readFileString(excludeFile)
          .pipe(Effect.catchIf(isNotFound, () => Effect.succeed("")));
        const lines = new Set(existing.split("\n"));
        const added = paths
          .map((entry) => `/${escapeGitignorePattern(entry)}`)
          .filter((line) => !lines.has(line));
        if (added.length === 0) return;
        const leading = existing !== "" && !existing.endsWith("\n") ? "\n" : "";
        // Through a temporary file, since the file is the user's.
        const temporary = `${excludeFile}.shigomori-tmp`;
        yield* fs.makeDirectory(path.dirname(excludeFile), { recursive: true });
        yield* fs.writeFileString(
          temporary,
          `${existing}${leading}${added.join("\n")}\n`,
        );
        yield* fs.rename(temporary, excludeFile);
      },
      (effect) => Effect.ignore(effect),
    );

    // A bare repo's HEAD names the default branch it was cloned with, which
    // no remote's HEAD records there.
    const bareHead = (repo: string) =>
      run(repo, ["rev-parse", "--is-bare-repository"]).pipe(
        Effect.flatMap((bare) =>
          bare.trim() === "true"
            ? run(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"])
            : Effect.succeed(""),
        ),
        Effect.map((head) => head.trim()),
        Effect.orElseSucceed(() => ""),
      );

    const resolvePrimaryRef = Effect.fn("Git.resolvePrimaryRef")(function* (
      repo: string,
      override?: string,
      remotes?: readonly string[],
    ) {
      const refs = yield* Effect.option(branchRefs(repo));
      if (Option.isNone(refs)) return Option.none<string>();
      const picked = pickDefaultRef(
        refs.value,
        override,
        remotes ?? (yield* listRemotes(repo)),
      );
      if (picked !== undefined) return Option.some(picked);
      const head = yield* bareHead(repo);
      const { locals } = refs.value;
      return Option.map(
        Option.fromUndefinedOr(locals.includes(head) ? head : locals[0]),
        (branch) => `refs/heads/${branch}`,
      );
    });

    const resolveDefaultBranch = Effect.fn("Git.resolveDefaultBranch")(
      function* (repo: string, override?: string) {
        return Option.map(
          yield* resolvePrimaryRef(repo, override),
          shortRefName,
        );
      },
    );

    const branchBases = Effect.fn("Git.branchBases")(function* (repo: string) {
      return parseBranchBases(
        yield* run(
          repo,
          ["config", "--get-regexp", "^branch\\..*\\.gh-merge-base$"],
          { okExitCodes: [1] },
        ).pipe(Effect.orElseSucceed(() => "")),
      );
    });

    const setBranchBase = Effect.fn("Git.setBranchBase")(function* (
      repo: string,
      branch: string,
      base: string | null,
    ) {
      yield* run(
        repo,
        base === null
          ? ["config", "--unset-all", baseKey(branch)]
          : ["config", "--replace-all", baseKey(branch), base],
        // Nothing to unset.
        { okExitCodes: [5] },
      );
    });

    const checkoutBranch = Effect.fn("Git.checkoutBranch")(function* (
      worktree: string,
      branch: string,
      remotes?: readonly string[],
    ) {
      // `git checkout origin/main` would detach HEAD, so a missing local
      // branch is made tracking the qualified ref (unambiguous when several
      // remotes share the name).
      const { target, track } = yield* resolveCheckoutRef(
        worktree,
        branch,
        remotes,
      );
      yield* run(worktree, [
        "checkout",
        ...(Option.isSome(track) ? ["--track"] : []),
        "--end-of-options",
        target,
        "--",
      ]);
    });

    const checkoutNewBranch = Effect.fn("Git.checkoutNewBranch")(function* (
      worktree: string,
      name: string,
    ) {
      yield* run(worktree, ["checkout", "--no-track", "-b", name]);
    });

    const createBranch = Effect.fn("Git.createBranch")(function* (input: {
      readonly repo: string;
      readonly name: string;
      readonly base?: string | undefined;
    }) {
      // Tracking set explicitly, so it doesn't hang on the user's
      // branch.autoSetupMerge. A local base (even feature/foo) must not
      // track, which would pin the upstream to a local ref.
      const track =
        input.base !== undefined &&
        splitRemoteRef(input.base, yield* listRemotes(input.repo))?.branch ===
          input.name &&
        !(yield* localBranchExists(input.repo, input.base)) &&
        (yield* remoteRefExists(input.repo, input.base));
      yield* run(input.repo, [
        "branch",
        track ? "--track" : "--no-track",
        "--",
        input.name,
        ...(input.base ? [input.base] : []),
      ]);
    });

    // `git branch -m` carries the branch's own base. The branches based
    // on it move to the new name here.
    const moveChildBases = Effect.fn("Git.moveChildBases")(function* (
      repo: string,
      from: string,
      to: string,
    ) {
      for (const [branch, base] of yield* branchBases(repo)) {
        if (base === from) yield* setBranchBase(repo, branch, to);
      }
    });

    const renameCurrentBranch = Effect.fn("Git.renameCurrentBranch")(function* (
      worktree: string,
      name: string,
    ) {
      const from = (yield* run(worktree, [
        "symbolic-ref",
        "--quiet",
        "--short",
        "HEAD",
      ])).trim();
      yield* run(worktree, ["branch", "-m", "--", name]);
      yield* moveChildBases(worktree, from, name);
    });

    const renameBranch = Effect.fn("Git.renameBranch")(function* (input: {
      readonly repo: string;
      readonly from: string;
      readonly to: string;
    }) {
      yield* run(input.repo, ["branch", "-m", "--", input.from, input.to]);
      yield* moveChildBases(input.repo, input.from, input.to);
    });

    // Git's own test of a branch in use, which `update-ref` skips: some
    // worktree's HEAD, or the branch a paused rebase or bisect returns to.
    // Answers that worktree's folder.
    const worktreeUsing = Effect.fn("Git.worktreeUsing")(function* (
      repo: string,
      ref: string,
    ) {
      const common = path.resolve(
        repo,
        (yield* run(repo, ["rev-parse", "--git-common-dir"])).trim(),
      );
      const linked = yield* fs
        .readDirectory(path.join(common, "worktrees"))
        .pipe(Effect.orElseSucceed((): string[] => []));
      const read = (dir: string, file: string) =>
        fs.readFileString(path.join(dir, file)).pipe(
          Effect.map((text) => text.trim()),
          Effect.orElseSucceed(() => ""),
        );
      for (const dir of [
        common,
        ...linked.map((name) => path.join(common, "worktrees", name)),
      ]) {
        if (
          (yield* read(dir, "HEAD")) === `ref: ${ref}` ||
          (yield* read(dir, "rebase-merge/head-name")) === ref ||
          (yield* read(dir, "rebase-apply/head-name")) === ref ||
          `refs/heads/${yield* read(dir, "BISECT_START")}` === ref
        ) {
          return dir === common
            ? path.dirname(common)
            : path.dirname(yield* read(dir, "gitdir"));
        }
      }
      return undefined;
    });

    // Without `at`, git refuses a branch that isn't merged, and the refusal
    // names the tip it read. With `at`, the branch goes merged or not, but only
    // from that tip, through git's compare-and-swap. Its config goes too, as
    // with `branch -D`.
    const deleteBranch = Effect.fn("Git.deleteBranch")(function* (input: {
      readonly repo: string;
      readonly name: string;
      readonly at?: string | undefined;
    }) {
      const ref = `refs/heads/${input.name}`;
      if (input.at === undefined) {
        const tip = (yield* run(input.repo, [
          "rev-parse",
          "--verify",
          "--end-of-options",
          ref,
        ])).trim();
        yield* run(input.repo, ["branch", "-d", "--", input.name]).pipe(
          Effect.catchTag("GitCommandError", (error) =>
            /not fully merged/.test(stderrOf(error))
              ? Effect.fail(
                  new BranchNotMergedError({ branch: input.name, tip }),
                )
              : Effect.fail(error),
          ),
        );
        return;
      }
      const using = yield* worktreeUsing(input.repo, ref);
      if (using !== undefined) {
        return yield* new GitRefusedError({
          reason: `${input.name} is checked out, or being rebased or bisected, in ${using}.`,
        });
      }
      // Without --no-deref a symbolic branch would delete the branch it
      // points at.
      yield* run(input.repo, [
        "update-ref",
        "--no-deref",
        "-d",
        ref,
        input.at,
      ]).pipe(
        Effect.catchTag("GitCommandError", (error) =>
          /but expected|unable to resolve/.test(stderrOf(error))
            ? Effect.fail(new BranchMovedError())
            : Effect.fail(error),
        ),
      );
      yield* run(input.repo, [
        "config",
        "--remove-section",
        `branch.${input.name}`,
      ]).pipe(Effect.ignore);
    });

    // `--directory` collapses a fully ignored directory into one
    // trailing-slash entry. -z keeps non-ASCII names raw, so they compare
    // equal to paths read off the disk.
    const listOthersIgnored = (repo: string, exclude: string) =>
      run(repo, [
        "ls-files",
        "-z",
        "--others",
        "--ignored",
        exclude,
        "--directory",
      ]).pipe(Effect.map(splitZ));

    const listIgnoredPaths = Effect.fn("Git.listIgnoredPaths")(function* (
      repo: string,
    ) {
      return yield* listOthersIgnored(repo, "--exclude-standard");
    });

    // Without `--directory` git names a repository it finds in an ignored
    // folder by a trailing-slash entry, never looking inside it. It also
    // lists every ignored file on the way, which for a node_modules runs to
    // megabytes.
    const listIgnoredRepos = Effect.fn("Git.listIgnoredRepos")(function* (
      repo: string,
    ) {
      const paths = yield* run(
        repo,
        ["ls-files", "-z", "--others", "--ignored", "--exclude-standard"],
        { maxOutputBytes: 256 * 1024 * 1024 },
      ).pipe(Effect.map(splitZ));
      return paths.filter((entry) => entry.endsWith("/"));
    });

    const listUntrackedMatching = Effect.fn("Git.listUntrackedMatching")(
      function* (repo: string, excludeFile: string) {
        return yield* listOthersIgnored(repo, `--exclude-from=${excludeFile}`);
      },
    );

    const listIgnoreRules = Effect.fn("Git.listIgnoreRules")(function* (
      worktree: string,
    ) {
      // Tracked .gitignores, and untracked ones git doesn't itself ignore.
      // The pathspec's * spans folders.
      const files = yield* run(worktree, [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ".gitignore",
        "*/.gitignore",
      ]).pipe(
        Effect.map(splitZ),
        Effect.orElseSucceed(() => [".gitignore"]),
      );
      const readRules = (file: string) =>
        fs.readFileString(file).pipe(
          Effect.map(ignoreRulesOf),
          Effect.orElseSucceed(() => []),
        );
      const rules: string[] = [];
      for (const file of files.toSorted()) {
        const folder = path.dirname(file) === "." ? "" : path.dirname(file);
        for (const rule of yield* readRules(path.join(worktree, file))) {
          rules.push(anchorRule(rule, folder));
        }
      }
      // The exclude file lives in the repository's git dir, which a
      // linked worktree only points at. Its rules read like the root's.
      const exclude = yield* gitPath(worktree, "info/exclude").pipe(
        Effect.orElseSucceed(() => ""),
      );
      if (exclude !== "") rules.push(...(yield* readRules(exclude)));
      return [...new Set(rules)].slice(0, MIRROR_IGNORES_LIMIT);
    });

    return {
      listRemoteEntries,
      listConfiguredRemoteEntries,
      branchRefs,
      listBranches,
      resolvePrimaryRef,
      resolveDefaultBranch,
      branchBases,
      setBranchBase,
      checkoutBranch,
      checkoutNewBranch,
      createBranch,
      renameCurrentBranch,
      renameBranch,
      deleteBranch,
      listIgnoredPaths,
      listIgnoredRepos,
      listUntrackedMatching,
      listIgnoreRules,
      appendExcludes,
    };
  });
