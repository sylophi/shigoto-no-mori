// Builds partial index and working-tree contents directly from -U0 line ranges
// against HEAD instead of applying patches, avoiding context-matching failures.
import { isUtf8 } from "node:buffer";
import {
  type FileHunks,
  type LineChange,
  sameRange,
} from "@shigomori/contracts/schemas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import { isNotFound } from "../platformErrors.ts";
import { decoder, GitRefusedError } from "./documents.ts";
import type { GitIndexArea } from "./gitIndex.ts";
import type { RunningArea } from "./running.ts";

const PATH_OPTS = ["-c", "core.quotePath=false", "--literal-pathspecs"];

const HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;

function parseChanges(patch: string): LineChange[] {
  return [...patch.matchAll(HEADER_RE)].map((m) => ({
    oldStart: Number(m[1]),
    oldCount: m[2] === undefined ? 1 : Number(m[2]),
    newStart: Number(m[3]),
    newCount: m[4] === undefined ? 1 : Number(m[4]),
  }));
}

function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

// Zero-length hunks point to the line they follow, so do not subtract 1.
const oldFrom = (c: LineChange) =>
  c.oldCount === 0 ? c.oldStart : c.oldStart - 1;
const newFrom = (c: LineChange) =>
  c.newCount === 0 ? c.newStart : c.newStart - 1;

const linesAt = (from: readonly string[], start: number, count: number) =>
  from.slice(start, start + count).join("");

const sameChange = (a: LineChange, b: LineChange) =>
  sameRange(a, b) && a.newStart === b.newStart && a.newCount === b.newCount;

const sameText = (a: string, b: string) =>
  a.replaceAll("\r\n", "\n") === b.replaceAll("\r\n", "\n");

function applyChanges(
  base: readonly string[],
  newer: readonly string[],
  picked: readonly LineChange[],
): string {
  const out: string[] = [];
  let at = 0;
  for (const change of picked.toSorted((a, b) => a.oldStart - b.oldStart)) {
    const from = oldFrom(change);
    out.push(...base.slice(at, from));
    out.push(
      ...newer.slice(newFrom(change), newFrom(change) + change.newCount),
    );
    at = from + change.oldCount;
  }
  out.push(...base.slice(at));
  return out.join("");
}

const resolvePicks = (
  changes: readonly LineChange[],
  picks: readonly LineChange[],
  same: (a: LineChange, b: LineChange) => boolean,
  stale: string,
) => {
  const found = picks.map((pick) => changes.find((c) => same(c, pick)));
  return found.some((c) => c === undefined)
    ? Effect.fail(new GitRefusedError({ reason: stale }))
    : Effect.succeed(found as LineChange[]);
};

const WHOLE_ONLY = "This file can only be ticked or discarded whole.";

export const staleCommit = (path: string) =>
  `${path} changed since its changes were ticked. Open it to check them.`;

export const makeHunks = ({
  running,
  gitIndex,
}: {
  readonly running: RunningArea;
  readonly gitIndex: GitIndexArea;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { run, withIndexLock } = running;
    const { snapshotPaths } = gitIndex;

    const diffHead = (worktree: string, file: string, cached: boolean) =>
      // diff-index avoids writing back the index stat cache.
      run(worktree, [
        ...PATH_OPTS,
        "diff-index",
        "-p",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "-U0",
        ...(cached ? ["--cached"] : []),
        "HEAD",
        "--",
        file,
      ]);

    const readHead = (worktree: string, file: string) =>
      run(worktree, ["cat-file", "blob", `HEAD:${file}`]).pipe(
        Effect.map(splitLines),
      );

    // Symlinks and non-UTF-8 files cannot be edited line-by-line.
    const readTree = (worktree: string, file: string) =>
      Effect.gen(function* () {
        const full = path.join(worktree, file);
        const symlink = yield* fs.readLink(full).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (symlink) return null;
        const raw = yield* fs.readFile(full);
        if (!isUtf8(raw)) return null;
        const changes = parseChanges(yield* diffHead(worktree, file, false));
        return {
          tree: splitLines(decoder.decode(raw)),
          changes,
        };
      });

    // editable is false when the index holds staged edits not present in the
    // working tree.
    const readIndexed = (
      worktree: string,
      file: string,
      tree: readonly string[],
      changes: readonly LineChange[],
    ) =>
      Effect.gen(function* () {
        const [index, indexDiff] = yield* Effect.all(
          [
            run(worktree, ["cat-file", "blob", `:${file}`]),
            diffHead(worktree, file, true),
          ],
          { concurrency: 2 },
        );
        const indexLines = splitLines(index);
        const staged = parseChanges(indexDiff);
        const indexed = changes.filter((change) =>
          staged.some(
            (s) =>
              sameRange(s, change) &&
              // Normalize line endings because the index stores LF while CRLF
              // checkouts smudge them.
              sameText(
                linesAt(indexLines, newFrom(s), s.newCount),
                linesAt(tree, newFrom(change), change.newCount),
              ),
          ),
        );
        const editable = staged.every((s) =>
          indexed.some((c) => sameRange(c, s)),
        );
        return { indexed, editable };
      });

    const writeIndexEntry = (worktree: string, file: string, content: string) =>
      Effect.gen(function* () {
        const [mode = "100644"] = (yield* run(worktree, [
          ...PATH_OPTS,
          "ls-files",
          "-s",
          "--",
          file,
        ])).split(" ");
        yield* Effect.scoped(
          Effect.gen(function* () {
            const scratch = yield* fs.makeTempDirectoryScoped({
              prefix: "shigomori-hunk-",
            });
            const blobFile = path.join(scratch, "blob");
            yield* fs.writeFileString(blobFile, content);
            // --path applies the file's clean filters like git add.
            const blob = (yield* run(worktree, [
              "hash-object",
              "-w",
              `--path=${file}`,
              "--",
              blobFile,
            ])).trim();
            yield* run(worktree, [
              "update-index",
              "--cacheinfo",
              `${mode},${blob},${file}`,
            ]);
          }),
        );
      });

    const readHunks = Effect.fn("Git.readHunks")(function* (
      worktree: string,
      file: string,
    ) {
      const [state, head] = yield* Effect.all(
        [readTree(worktree, file), run(worktree, ["rev-parse", "HEAD"])],
        { concurrency: 2 },
      );
      return {
        head: head.trim(),
        changes: state?.changes ?? [],
      } satisfies FileHunks;
    });

    // Caller must hold the worktree index lock.
    const stageHunks = (
      worktree: string,
      file: string,
      picks: readonly LineChange[],
    ) =>
      Effect.gen(function* () {
        const [state, head] = yield* Effect.all(
          [
            readTree(worktree, file).pipe(
              Effect.catchIf(
                (error) =>
                  error instanceof PlatformError.PlatformError &&
                  isNotFound(error),
                () =>
                  Effect.fail(
                    new GitRefusedError({ reason: staleCommit(file) }),
                  ),
              ),
            ),
            readHead(worktree, file),
          ],
          { concurrency: 2 },
        );
        if (!state) return yield* new GitRefusedError({ reason: WHOLE_ONLY });
        const picked = yield* resolvePicks(
          state.changes,
          picks,
          sameRange,
          staleCommit(file),
        );
        yield* writeIndexEntry(
          worktree,
          file,
          applyChanges(head, state.tree, picked),
        );
      });

    const discardHunks = Effect.fn("Git.discardHunks")(function* (input: {
      readonly worktree: string;
      readonly path: string;
      readonly changes: readonly LineChange[];
    }) {
      const { worktree, path: file, changes: picks } = input;
      return yield* withIndexLock(
        worktree,
        Effect.gen(function* () {
          const state = yield* readTree(worktree, file);
          if (!state) {
            return yield* new GitRefusedError({ reason: WHOLE_ONLY });
          }
          const { tree, changes } = state;
          const picked = yield* resolvePicks(
            changes,
            picks,
            sameChange,
            `${file} changed since it was shown. Try again.`,
          );
          const [{ indexed, editable }, head] = yield* Effect.all(
            [
              readIndexed(worktree, file, tree, changes),
              readHead(worktree, file),
            ],
            { concurrency: 2 },
          );
          const snapshot = yield* snapshotPaths(worktree, [file]);
          const kept = changes.filter((c) => !picked.includes(c));
          // --filters smudges HEAD to match working-tree line endings and
          // filters.
          const checkedOut = splitLines(
            yield* run(worktree, ["cat-file", "--filters", `HEAD:${file}`]),
          );
          yield* fs.writeFileString(
            path.join(worktree, file),
            applyChanges(checkedOut, tree, kept),
          );
          if (editable && picked.some((c) => indexed.includes(c))) {
            yield* writeIndexEntry(
              worktree,
              file,
              applyChanges(
                head,
                tree,
                kept.filter((c) => indexed.includes(c)),
              ),
            );
          }
          return snapshot;
        }),
      );
    });

    return { readHunks, stageHunks, discardHunks };
  });

export type HunksArea = Effect.Success<ReturnType<typeof makeHunks>>;
