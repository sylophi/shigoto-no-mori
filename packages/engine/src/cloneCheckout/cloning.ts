import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as NativeFs from "../NativeFs.ts";
import * as Git from "../Git.ts";
import {
  ancestors,
  checkoutConverts,
  type IndexStat,
  indexBody,
  indexStatOf,
  parseLsFilesDebug,
  parseLsTree,
  type SourceEntry,
  type TreeEntry,
  verifiedRecord,
} from "../gitIndex.ts";
import * as Paths from "../Paths.ts";
import { CloneFailed, LEFT_TO_GIT, sameConversions } from "./documents.ts";
import {
  attributeCutoffs,
  attributeLooks,
  caseCollisions,
  clonablePaths,
  planUnits,
  refusedByGit,
  stale,
  verdicts,
} from "./plan.ts";
import type { ReadsArea } from "./reads.ts";
import type { VerifiedArea } from "./verified.ts";

const fail = (reason: CloneFailed["reason"]) => (cause: unknown) =>
  new CloneFailed({ reason, cause });

export const makeCloning = ({
  reads: { umask, lstatUnder, lstatAll, readConversions, blobId },
  verified: { recordsOf, keepRecords },
}: {
  readonly reads: ReadsArea;
  readonly verified: VerifiedArea;
}) =>
  Effect.gen(function* () {
    const git = yield* Git.Git;
    const nativeFs = yield* NativeFs.NativeFs;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const digest = yield* Digest.Digest;
    const paths = yield* Paths.Paths;

    // A clone can leave a flag pinning a file, or a folder that can't be listed
    // or emptied.
    const forceRemove = (target: string) =>
      fs.remove(target, { recursive: true, force: true }).pipe(
        Effect.catch(() =>
          Effect.gen(function* () {
            yield* nativeFs
              .clearFlags({ root: target })
              .pipe(Stream.runDrain, Effect.ignore);
            const entries = yield* nativeFs.lstat({ root: target }).pipe(
              Stream.runCollect,
              Effect.orElseSucceed(() => []),
            );
            for (const entry of entries) {
              if (
                !NativeFs.isFailed(entry) &&
                (entry.mode & NativeFs.S_IFMT) === NativeFs.S_IFDIR
              ) {
                yield* fs
                  .chmod(path.join(target, entry.path), 0o700)
                  .pipe(Effect.ignore);
              }
            }
            yield* fs.remove(target, { recursive: true, force: true });
          }),
        ),
      );

    const clone = Effect.fn("CloneCheckout.clone")(function* (
      source: string,
      worktree: string,
    ) {
      // Before anything is read: an attributes file changed after this changed
      // what the reads went by.
      const started = yield* Clock.currentTimeNanos;
      const mask = yield* umask;

      // A rewrite between the two mtime looks (a concurrent git) leaves the
      // raciness cutoff unknown, so nothing is cloned on its word.
      const readIndex = Effect.gen(function* () {
        const index = yield* git.gitPath(source, "index");
        const mtime = lstatAll([index]).pipe(
          Effect.map((found) => found.get(index)),
        );
        const before = yield* mtime;
        const listed = yield* git.run(source, [
          "ls-files",
          "-s",
          "-z",
          "--debug",
        ]);
        const after = yield* mtime;
        if (
          before === undefined ||
          after === undefined ||
          before.mtimeSec !== after.mtimeSec ||
          before.mtimeNsec !== after.mtimeNsec
        ) {
          return yield* new CloneFailed({ reason: "index-changed" });
        }
        const { mtimeSec: sec, mtimeNsec: nsec } = indexStatOf(before);
        return { listed, sec, nsec };
      });

      const readAttributeFiles = Effect.gen(function* () {
        const home = paths.configHome;
        const [rawGlobalAttrs, infoAttrs, origins] = yield* Effect.all(
          [
            git
              .run(source, ["config", "--path", "--get", "core.attributesFile"])
              .pipe(Effect.orElseSucceed(() => "")),
            git.gitPath(source, "info/attributes"),
            git
              .run(source, [
                "config",
                "--list",
                "--show-origin",
                "--name-only",
                "-z",
              ])
              .pipe(Effect.orElseSucceed(() => "")),
          ],
          { concurrency: 3 },
        );
        let globalAttrs = rawGlobalAttrs.trim();
        if (globalAttrs === "")
          globalAttrs = path.join(home, "git", "attributes");
        else if (!path.isAbsolute(globalAttrs)) {
          globalAttrs = path.join(source, globalAttrs);
        }
        const fields = origins.split("\0");
        const configFiles: string[] = [];
        for (let i = 0; i + 1 < fields.length; i += 2) {
          const field = fields[i] ?? "";
          if (!field.startsWith("file:")) continue;
          const file = field.slice("file:".length);
          configFiles.push(
            path.isAbsolute(file) ? file : path.join(source, file),
          );
        }
        configFiles.push(
          path.join(paths.home, ".gitconfig"),
          path.join(home, "git", "config"),
        );
        return { globalAttrs, infoAttrs, configFiles };
      });

      const readTargets = Effect.gen(function* () {
        const targets = parseLsTree(
          yield* git
            .run(worktree, ["ls-tree", "-r", "-z", "--full-tree", "HEAD"])
            .pipe(Effect.mapError(fail("read"))),
        );
        if (targets.some(refusedByGit)) {
          return yield* new CloneFailed({ reason: "refused-path" });
        }
        const targetPaths = targets
          .map((target) => `${target.path}\0`)
          .join("");
        const targetOids = targets
          .filter((target) => target.mode !== 0o160000)
          .map((target) => `${target.oid}\n`)
          .join("");
        const [conversions, sizes] = yield* Effect.all(
          [
            readConversions(source, worktree, targetPaths),
            git.run(
              worktree,
              [
                "cat-file",
                "--buffer",
                "--batch-check=%(objectname) %(objectsize)",
              ],
              { stdin: targetOids },
            ),
          ],
          { concurrency: 2 },
        );
        return { targets, targetPaths, conversions, sizes };
      });

      const reads = yield* Effect.all(
        {
          target: readTargets,
          index: readIndex,
          others: git.run(source, [
            "ls-files",
            "-z",
            "--others",
            "--directory",
          ]),
          format: git.run(worktree, ["rev-parse", "--show-object-format"]),
          attributeFiles: readAttributeFiles,
        },
        { concurrency: "unbounded" },
      ).pipe(
        Effect.catchTags({
          GitCommandError: (error) => Effect.fail(fail("read")(error)),
          GitOutputTooLargeError: (error) => Effect.fail(fail("read")(error)),
        }),
      );
      const { targets, targetPaths, conversions, sizes } = reads.target;

      // SHA-1 alone: git's sha256 format is experimental, and GitHub hosts
      // none.
      const format = reads.format.trim();
      if (format !== "sha1") {
        return yield* new CloneFailed({
          reason: "unknown-format",
          cause: format,
        });
      }
      const sourceEntries = yield* Effect.try({
        try: () => parseLsFilesDebug(reads.index.listed),
        catch: fail("read"),
      });
      const converted = checkoutConverts(conversions.attr, conversions.config);
      for (const p of checkoutConverts(
        conversions.sourceAttr,
        conversions.sourceConfig,
      )) {
        converted.add(p);
      }
      const blobSize = new Map<string, number>();
      for (const line of sizes.split("\n")) {
        const [oid, size] = line.split(" ");
        if (oid !== undefined && size !== undefined && /^\d+$/.test(size)) {
          blobSize.set(oid, Number(BigInt.asUintN(32, BigInt(size))));
        }
      }

      // A conflicted path's stage entries carry stage bits, which
      // ordinaryIndexFlags turns down.
      const bySourcePath = new Map<string, SourceEntry>(
        sourceEntries.map((entry) => [entry.path, entry]),
      );
      const clonable = clonablePaths({
        targets,
        bySourcePath,
        blobSize,
        converted,
        symlinks: conversions.config.symlinks,
        collides: caseCollisions(targets),
        indexSec: reads.index.sec,
        indexNsec: reads.index.nsec,
      });
      const { units, parents, targetDirs, tracked } = planUnits({
        targets,
        sourceEntries,
        others: reads.others.split("\0"),
        clonable,
      });
      yield* Effect.forEach(
        parents,
        (parent) =>
          fs.makeDirectory(path.join(worktree, parent), { recursive: true }),
        { concurrency: 8, discard: true },
      ).pipe(Effect.mapError(fail("clone")));
      const cloned = yield* nativeFs
        .clone({ from: source, to: worktree, paths: units })
        .pipe(Stream.runCollect, Effect.mapError(fail("clone")));
      // Gone from the source since its index was written, or not ours to read:
      // git writes it instead.
      const refused = cloned.find(
        (entry) =>
          NativeFs.isFailed(entry) && !LEFT_TO_GIT.has(entry.error.code),
      );
      if (refused !== undefined) {
        return yield* new CloneFailed({ reason: "clone", cause: refused });
      }

      // A whole-directory clone also took whatever appeared since the source
      // was listed, and names as the source's disk spells them.
      yield* pruneUntracked(
        worktree,
        units.filter((unit) => targetDirs.has(unit)),
        tracked,
        targetDirs,
        0o777 & ~mask,
      ).pipe(Effect.mapError(fail("clone")));

      const { folders, toLstat } = attributeLooks(
        source,
        clonable,
        reads.attributeFiles,
      );
      const { newest, attrsChanged, realDir } = attributeCutoffs(
        source,
        folders,
        reads.attributeFiles,
        yield* lstatAll(toLstat),
      );
      // Changed attributes may make a checkout write what the conversion
      // checks didn't expect, so git checks out with the ones in force now.
      if (newest >= started) {
        const again = yield* readConversions(
          source,
          worktree,
          targetPaths,
        ).pipe(Effect.option);
        if (
          Option.isNone(again) ||
          !sameConversions(again.value, conversions)
        ) {
          return yield* new CloneFailed({ reason: "attributes-changed" });
        }
      }

      const clonableList = [...clonable];
      const verified = clonableList.some((p) =>
        stale(p, bySourcePath, attrsChanged),
      )
        ? yield* recordsOf(source)
        : new Map<string, string>();

      const [sourceStats, cloneStats, sourceXattrs] = yield* Effect.all(
        [
          lstatUnder(source, clonableList),
          lstatUnder(worktree, clonableList),
          nativeFs.xattrs({ root: source, paths: clonableList }).pipe(
            Stream.runCollect,
            Effect.map(
              (entries) =>
                new Map(
                  entries.flatMap((entry) =>
                    NativeFs.isFailed(entry) ? [] : [[entry.path, entry.names]],
                  ),
                ),
            ),
          ),
        ],
        { concurrency: 3 },
      ).pipe(Effect.mapError(fail("clone")));
      const { kept, rejected, toHash } = verdicts({
        clonable: clonableList,
        bySourcePath,
        sourceStats,
        cloneStats,
        sourceXattrs,
        realDir,
        mask,
        attrsChanged,
        verified,
      });
      const proven = new Map<string, string>();
      const hashes = yield* Effect.forEach(
        toHash,
        ({ p, entry }) =>
          blobId(path.join(worktree, p), entry.mode).pipe(Effect.option),
        { concurrency: 4 },
      );
      toHash.forEach(({ p, entry, stat, record }, index) => {
        const oid = hashes[index];
        if (oid !== undefined && Option.contains(oid, entry.oid)) {
          kept.set(p, stat);
          proven.set(p, record);
        } else {
          rejected.push(p);
        }
      });
      const hashed = toHash.length;
      // Removed for git to write afresh: it may carry what git can't overwrite.
      yield* Effect.forEach(
        rejected,
        (p) => forceRemove(path.join(worktree, p)),
        { concurrency: 8, discard: true },
      ).pipe(Effect.mapError(fail("clone")));

      if (proven.size > 0) {
        yield* keepRecords(source, proven, (file, record) => {
          const entry = bySourcePath.get(file);
          return (
            entry !== undefined &&
            verifiedRecord(entry.oid, entry.stat) === record
          );
        });
      }

      // Submodules' empty folders included, in index order as a checkout would.
      const toGit = targets
        .filter((target) => !kept.has(target.path))
        .map((target) => target.path);
      yield* writeIndex(worktree, targets, kept).pipe(
        Effect.mapError(fail("write")),
      );
      if (toGit.length > 0) {
        // -f: a path cloned and then turned down is overwritten. -u records the
        // stat.
        yield* git
          .run(worktree, ["checkout-index", "-f", "-u", "-z", "--stdin"], {
            stdin: toGit.join("\0"),
          })
          .pipe(Effect.mapError(fail("write")));
      }
      return { cloned: kept.size, written: toGit.length, hashed };
    });

    // Each folder gets what a checkout creates it with: no file flags, no
    // extended attributes but the one the OS stamps.
    const pruneUntracked = Effect.fnUntraced(function* (
      worktree: string,
      dirs: ReadonlyArray<string>,
      tracked: ReadonlySet<string>,
      targetDirs: ReadonlySet<string>,
      dirMode: number,
    ) {
      // A child of a removed entry goes with it.
      const plans = yield* Effect.forEach(
        dirs,
        (unit) =>
          nativeFs.lstat({ root: path.join(worktree, unit) }).pipe(
            Stream.runCollect,
            Effect.flatMap((entries) => {
              const keep: Array<{ rel: string; chmod: boolean }> = [];
              const gone: string[] = [];
              const goneSet = new Set<string>();
              for (const entry of entries.toSorted((a, b) =>
                a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
              )) {
                // A folder the walk couldn't read may hold what must go.
                if (NativeFs.isFailed(entry)) {
                  if (entry.error.code === "ENOENT") continue;
                  return Effect.fail(entry.error);
                }
                const rel = entry.path === "." ? unit : `${unit}/${entry.path}`;
                if ([...ancestors(rel)].some((dir) => goneSet.has(dir))) {
                  continue;
                }
                const isDir =
                  (entry.mode & NativeFs.S_IFMT) === NativeFs.S_IFDIR;
                if (isDir ? targetDirs.has(rel) : tracked.has(rel)) {
                  if (isDir) {
                    keep.push({
                      rel,
                      chmod: (entry.mode & 0o7777) !== dirMode,
                    });
                  }
                } else {
                  gone.push(rel);
                  goneSet.add(rel);
                }
              }
              return Effect.succeed({ keep, gone });
            }),
          ),
        { concurrency: 4 },
      );
      const keep = plans.flatMap((plan) => plan.keep);
      yield* Effect.forEach(
        plans.flatMap((plan) => plan.gone),
        (rel) => forceRemove(path.join(worktree, rel)),
        { concurrency: 8, discard: true },
      );
      yield* Effect.forEach(
        keep.filter((dir) => dir.chmod),
        ({ rel }) => fs.chmod(path.join(worktree, rel), dirMode),
        { concurrency: 8, discard: true },
      );
      if (keep.length > 0) {
        const folders = keep.map(({ rel }) => rel);
        yield* nativeFs
          .clearFlags({ root: worktree, paths: folders })
          .pipe(Stream.runDrain);
        yield* nativeFs
          .xattrs({ root: worktree, paths: folders, strip: true })
          .pipe(Stream.runDrain);
      }
    });

    // Through git's own lock file, so a concurrent git in the worktree fails
    // cleanly instead of losing a write.
    const writeIndex = Effect.fnUntraced(function* (
      worktree: string,
      targets: ReadonlyArray<TreeEntry>,
      stats: ReadonlyMap<string, IndexStat>,
    ) {
      const body = indexBody(targets, stats);
      const sum = yield* digest.digest(Digest.sha1, body);
      const file = new Uint8Array(body.length + sum.length);
      file.set(body);
      file.set(sum, body.length);
      const index = yield* git.gitPath(worktree, "index");
      const lock = `${index}.lock`;
      yield* fs.writeFile(lock, file, { flag: "wx", mode: 0o666 });
      yield* fs
        .rename(lock, index)
        .pipe(Effect.tapError(() => fs.remove(lock).pipe(Effect.ignore)));
    });

    return { forceRemove, clone };
  });
