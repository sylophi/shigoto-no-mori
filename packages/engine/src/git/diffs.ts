import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { splitZ } from "../gitParse.ts";
import { PATCH_CONFIG, PATCH_FLAGS, PATCH_MAX_OUTPUT } from "./documents.ts";
import type { RunningArea } from "./running.ts";

export const makeDiffs = ({ running }: { readonly running: RunningArea }) =>
  Effect.gen(function* () {
    const { run, runBytes, gitPath } = running;
    const fs = yield* FileSystem.FileSystem;
    const pathOf = yield* Path.Path;
    const fileDiff = Effect.fn("Git.fileDiff")(function* (input: {
      readonly worktree: string;
      readonly paths: readonly string[];
      readonly untracked: boolean;
    }) {
      const { worktree, paths, untracked } = input;
      const file = paths.at(-1);
      if (file === undefined) return "";
      // A path is a filename, never a pattern: otherwise `a[1].txt` is a
      // glob, and the pane for one file answers with another's hunks.
      const pathspec = ["-c", "core.quotePath=false", "--literal-pathspecs"];
      // `--no-index` reads straight off the disk, so it would answer for a
      // path git doesn't count as a change (an ignored .env). Read-only
      // peers reach this, so git says first whether it is an untracked change.
      let unindexed = false;
      if (untracked) {
        // Output past the cap still fails: an answer cut short says
        // nothing about whether the file is there.
        const known = yield* run(
          worktree,
          [
            ...pathspec,
            "ls-files",
            "--others",
            "--exclude-standard",
            "--",
            file,
          ],
          { anyExit: true },
        ).pipe(Effect.catchTags({ GitCommandError: () => Effect.succeed("") }));
        unindexed = known !== "";
      }
      // Full blob ids, since a binary file's new side is read back by
      // its id, and only a full one reaches the disk (isWorkingTreeBlob).
      const patch = Effect.fnUntraced(function* (
        command: readonly string[],
        operands: readonly string[],
      ) {
        return yield* run(
          worktree,
          [
            ...pathspec,
            ...PATCH_CONFIG,
            ...command,
            "--no-color",
            "--full-index",
            ...PATCH_FLAGS,
            ...operands,
          ],
          { anyExit: true, maxOutputBytes: PATCH_MAX_OUTPUT },
        ).pipe(Effect.catchTags({ GitCommandError: () => Effect.succeed("") }));
      });
      if (unindexed)
        return yield* patch(["diff", "--no-index"], ["--", "/dev/null", file]);
      // diff-index never writes the index back. A file added with
      // `git add -N`, which the status reads as untracked, comes out as new.
      const tracked = yield* patch(
        ["diff-index", "-p", "-M"],
        ["HEAD", "--", ...paths],
      );
      const prev = paths.length > 1 ? paths[0] : undefined;
      if (prev === undefined || /^rename to /m.test(tracked)) return tracked;
      // The status pairs a rename by the index, and this diff by
      // similarity, so a file moved and then rewritten comes out above as
      // a deletion and an addition. Its row is the old path's committed
      // side against the new path's working side. 0% similarity marks it a
      // rename to a parser that reads one off that line.
      const rewritten = yield* patch(["diff"], [`HEAD:${prev}`, "--", file]);
      if (rewritten === "" || rewritten.includes("\ndiff --git ")) {
        return tracked;
      }
      return rewritten.replace("\n", "\nsimilarity index 0%\n");
    });

    const readBlob = Effect.fn("Git.readBlob")(function* (input: {
      readonly repo: string;
      readonly oid: string;
      readonly maxBytes: number;
    }) {
      const object = `${input.oid}^{blob}`;
      const size = yield* run(input.repo, [
        "cat-file",
        "-s",
        "--end-of-options",
        object,
      ]).pipe(
        Effect.map((out) => Option.some(Number(out))),
        Effect.catchTags({
          GitCommandError: () => Effect.succeed(Option.none<number>()),
        }),
      );
      if (Option.isNone(size)) return Option.none();
      if (size.value > input.maxBytes) {
        return Option.some({ size: size.value, bytes: undefined });
      }
      const bytes = yield* runBytes(
        input.repo,
        ["cat-file", "blob", "--end-of-options", object],
        { maxOutputBytes: input.maxBytes },
      );
      return Option.some({ size: bytes.length, bytes });
    });

    // Only by a full id, and only for what git counts as the worktree's (no
    // ignored .env), so no guess reaches a file. A symlink stays out too.
    const isWorkingTreeBlob = Effect.fn("Git.isWorkingTreeBlob")(
      function* (input: {
        readonly worktree: string;
        readonly oid: string;
        readonly path: string;
        readonly maxBytes: number;
      }) {
        const { worktree, oid, path } = input;
        if (oid.length < 40) return false;
        const listed = yield* run(worktree, [
          "--literal-pathspecs",
          "ls-files",
          "-z",
          "--cached",
          "--others",
          "--exclude-standard",
          "--",
          path,
        ]);
        if (!splitZ(listed).includes(path)) return false;
        const file = pathOf.join(worktree, path);
        const isLink = yield* fs.readLink(file).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (isLink) return false;
        // Sized before hashing, which reads the whole file. Not a pipe
        // either, which would hold hash-object waiting for a writer.
        const info = yield* fs.stat(file);
        if (info.type !== "File" || Number(info.size) > input.maxBytes) {
          return false;
        }
        const hash = yield* run(worktree, ["hash-object", "--", path]);
        return hash.trim() === oid;
      },
      Effect.orElseSucceed(() => false),
    );

    // A merge's patch is against its first parent, as a plain patch rather
    // than a combined one. Paths come out unescaped (core.quotePath) here
    // and in the other diffs, since the file list opens them, and blob ids
    // in full, since a binary file's sides are read back by them.
    const commitDiff = Effect.fn("Git.commitDiff")(function* (
      worktree: string,
      hash: string,
    ) {
      return yield* run(
        worktree,
        [
          "-c",
          "core.quotePath=false",
          ...PATCH_CONFIG,
          "show",
          "--format=",
          "--no-color",
          "--full-index",
          ...PATCH_FLAGS,
          "--diff-merges=first-parent",
          "--end-of-options",
          hash,
          "--",
        ],
        { maxOutputBytes: PATCH_MAX_OUTPUT, anyExit: true },
      ).pipe(Effect.catchTags({ GitCommandError: () => Effect.succeed("") }));
    });

    // Both have to be commits the repository already holds.
    const mergeBaseDiff = Effect.fn("Git.mergeBaseDiff")(function* (input: {
      readonly repo: string;
      readonly base: string;
      readonly head: string;
    }) {
      return yield* run(
        input.repo,
        [
          "-c",
          "core.quotePath=false",
          ...PATCH_CONFIG,
          "diff",
          "--no-color",
          "--full-index",
          ...PATCH_FLAGS,
          "--end-of-options",
          `${input.base}...${input.head}`,
        ],
        { maxOutputBytes: PATCH_MAX_OUTPUT },
      );
    });

    // Untracked files come in as intent-to-add entries of a scratch copy of
    // the index, so the real one is untouched and an unstaged move still
    // reads as a rename.
    const branchDiff = Effect.fn("Git.branchDiff")(function* ({
      worktree,
      base,
    }: {
      readonly worktree: string;
      readonly base: string;
    }) {
      const scratch = yield* fs
        .makeTempDirectoryScoped({ prefix: "sm-branch-diff-" })
        .pipe(Effect.orDie);
      const index = pathOf.join(scratch, "index");
      yield* fs
        .copyFile(yield* gitPath(worktree, "index"), index)
        .pipe(Effect.orDie);
      const env = { GIT_INDEX_FILE: index };
      yield* run(worktree, ["add", "-A", "-N"], { env });
      return yield* run(
        worktree,
        [
          "-c",
          "core.quotePath=false",
          ...PATCH_CONFIG,
          "diff-index",
          "-p",
          "-M",
          "--no-color",
          "--full-index",
          ...PATCH_FLAGS,
          "--merge-base",
          "--end-of-options",
          base,
          "--",
        ],
        { env, maxOutputBytes: PATCH_MAX_OUTPUT },
      );
    }, Effect.scoped);

    return {
      fileDiff,
      readBlob,
      isWorkingTreeBlob,
      commitDiff,
      mergeBaseDiff,
      branchDiff,
    };
  });
