import { isRealBranch } from "@shigomori/contracts/schemas/project";
import type {
  WorktreeDiskUsage,
  WorktreeHygiene,
} from "@shigomori/contracts/schemas/hygiene";
import { UnknownWorktreeError } from "@shigomori/contracts/errors";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as NativeFs from "./NativeFs.ts";
import * as Git from "./Git.ts";
import { keptAnswers } from "./keptAnswers.ts";
import type { RegisteredProject } from "./Registry.ts";
import {
  isSameOrInside,
  relativeInside,
  trimTrailingSlashes,
} from "@shigomori/contracts/projectPaths";
import * as Worktrees from "./Worktrees.ts";

// bytes is du-style allocated blocks (each inode once). reclaimableBytes
// excludes shared clones and hard links with external references.
type DiskUsage = Omit<WorktreeDiskUsage, "worktreeId">;

export class Hygiene extends Context.Service<
  Hygiene,
  {
    readonly facts: (
      project: RegisteredProject,
    ) => Effect.Effect<ReadonlyArray<WorktreeHygiene>, Git.GitError>;
    readonly diskUsage: (
      project: RegisteredProject,
      worktreeId: string,
    ) => Effect.Effect<WorktreeDiskUsage, UnknownWorktreeError | Git.GitError>;
  }
>()("sm/engine/Hygiene") {}

// Excluded from lastActivityAt (matched against files too so a linked
// worktree's .git file does not count).
const ACTIVITY_EXCLUDED = new Set([
  ".git",
  ".shigomori",
  "node_modules",
  ".venv",
  "venv",
  "vendor",
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  ".parcel-cache",
  "coverage",
  "__pycache__",
]);

type PrimaryCandidate = {
  readonly ref: string;
  readonly full: string;
  readonly tree: string | null;
};

const PROBE_SLOTS = 6;
const WALK_SLOTS = 3;

const ownBytes = (allocated: number, privateBytes: number | undefined) =>
  privateBytes === undefined ? allocated : Math.min(privateBytes, allocated);

const make = Effect.gen(function* () {
  const git = yield* Git.Git;
  const nativeFs = yield* NativeFs.NativeFs;
  const worktrees = yield* Worktrees.Worktrees;
  const walks = yield* Semaphore.make(WALK_SLOTS);
  const probes = yield* Semaphore.make(PROBE_SLOTS);

  const headCommit = (worktree: string) =>
    git.run(worktree, ["log", "-1", "--format=%ct%n%h"]).pipe(
      Effect.map((stdout) => {
        const [seconds, hash] = stdout.trim().split("\n");
        const at = Number(seconds);
        return {
          at: Number.isFinite(at) ? Math.floor(at * 1000) : null,
          hash: hash?.trim() || null,
        };
      }),
      Effect.orElseSucceed(() => ({ at: null, hash: null })),
    );

  // Return null on failure instead of 0 so unreadable repos are never marked
  // clean.
  const uniqueCommits = (worktree: string, ref: string) =>
    git.run(worktree, ["rev-list", "--count", `${ref}..HEAD`]).pipe(
      Effect.map((stdout) => {
        const count = Number(stdout.trim());
        return Number.isInteger(count) && count >= 0 ? count : null;
      }),
      Effect.orElseSucceed(() => null),
    );

  // Treat read failures as dirty to avoid marking an unreadable worktree safe
  // to delete.
  const hasUntracked = (worktree: string) =>
    git
      .run(worktree, [
        "ls-files",
        "--others",
        "--exclude-standard",
        "--directory",
        "--no-empty-directory",
        "-z",
      ])
      .pipe(
        Effect.map((stdout) => stdout.length > 0),
        Effect.orElseSucceed(() => true),
      );

  // Detects squash and rebase merges via merge-tree. Treat conflicts as
  // unmerged because git writes the candidate side for binary or deleted
  // conflicts.
  const contentAlreadyIn = (
    repo: string,
    candidate: PrimaryCandidate,
    head: string,
  ) =>
    candidate.tree === null
      ? Effect.succeed(false)
      : git
          .run(repo, ["merge-tree", "--write-tree", candidate.full, head])
          .pipe(
            Effect.map(
              (merged) => merged.split("\n", 1)[0]?.trim() === candidate.tree,
            ),
            Effect.orElseSucceed(() => false),
          );

  // Check canonical remote ref before local branch so reported primaryRef
  // prefers the remote.
  const candidatesOf = (repo: string, target: Worktrees.PrimaryTarget) =>
    Effect.gen(function* () {
      if (target.primaryRef === "") return [];
      const refs = [{ ref: target.primaryRef, full: target.primaryFullRef }];
      if (
        target.remote !== "" &&
        (yield* git.localBranchExists(repo, target.primaryBranch))
      ) {
        refs.push({
          ref: target.primaryBranch,
          full: `refs/heads/${target.primaryBranch}`,
        });
      }
      const resolved = yield* Effect.forEach(
        refs,
        (named) =>
          git.treeOf(repo, named.full).pipe(
            Effect.map((tree): PrimaryCandidate => ({ ...named, tree })),
            Effect.orElseSucceed((): PrimaryCandidate => ({
              ...named,
              tree: null,
            })),
          ),
        { concurrency: "unbounded" },
      );
      // Skip the local fallback when it points to the exact same tree as the
      // remote ref, avoiding duplicate rev-list and merge-tree passes.
      const [first, second] = resolved;
      if (
        first !== undefined &&
        second !== undefined &&
        first.tree !== null &&
        first.tree === second.tree
      ) {
        return [first];
      }
      return resolved;
    });

  const factsOf = (
    identity: Worktrees.IdentityRow,
    repo: string,
    candidates: ReadonlyArray<PrimaryCandidate>,
    primaryBranch: string,
  ) =>
    Effect.gen(function* () {
      const head = yield* headCommit(identity.path);
      const base: WorktreeHygiene = {
        worktreeId: identity.id,
        lastCommitAt: head.at,
        headHash: head.hash,
        uniqueCommits: null,
        contentAlreadyInPrimary: false,
        primaryRef: candidates[0]?.ref ?? null,
        holdsPrimaryBranch:
          !identity.detached && identity.branch === primaryBranch,
        untracked: false,
      };
      if (
        candidates.length === 0 ||
        identity.isPrimary ||
        identity.detached ||
        !isRealBranch(identity.branch)
      ) {
        return base;
      }
      // Pass full ref name so git does not match a same-named tag first.
      let fallback: WorktreeHygiene | null = null;
      for (const candidate of candidates) {
        const unique = yield* uniqueCommits(identity.path, candidate.full);
        if (unique === null) continue;
        if (
          unique === 0 ||
          (yield* contentAlreadyIn(
            repo,
            candidate,
            `refs/heads/${identity.branch}`,
          ))
        ) {
          return {
            ...base,
            primaryRef: candidate.ref,
            uniqueCommits: unique,
            contentAlreadyInPrimary: true,
            untracked: yield* hasUntracked(identity.path),
          };
        }
        fallback ??= {
          ...base,
          primaryRef: candidate.ref,
          uniqueCommits: unique,
        };
      }
      return fallback ?? base;
    });

  const identities = yield* keptAnswers(
    (project: RegisteredProject) =>
      worktrees
        .identityList([project], { primaryRef: false })
        .pipe(
          Effect.flatMap(({ rows, skipped }) =>
            skipped[0] === undefined
              ? Effect.succeed(rows)
              : Effect.fail(skipped[0].error),
          ),
        ),
    "10 seconds",
  );

  // Pass only plain fields so keptAnswers hashes the key by value.
  const identitiesOf = (project: RegisteredProject) =>
    identities.get({
      id: project.id,
      name: project.name,
      path: project.path,
    });

  const facts = Effect.fn("Hygiene.facts")(function* (
    project: RegisteredProject,
  ) {
    const [listed, target] = yield* Effect.all(
      [identitiesOf(project), worktrees.primaryTarget(project)],
      { concurrency: 2 },
    );
    const candidates = yield* candidatesOf(project.path, target);
    return yield* Effect.forEach(
      listed,
      (identity) =>
        probes.withPermit(
          factsOf(identity, project.path, candidates, target.primaryBranch),
        ),
      { concurrency: "unbounded" },
    );
  });

  const measure = Effect.fn("Hygiene.measure")(function* (
    root: string,
    exclude: ReadonlyArray<string>,
  ) {
    const base = trimTrailingSlashes(root);
    const skip = exclude.flatMap(
      (path) => relativeInside(trimTrailingSlashes(path), base) ?? [],
    );
    const countsAsActivity = (rel: string) =>
      rel.split("/").every((part) => !ACTIVITY_EXCLUDED.has(part));
    const total = {
      bytes: 0,
      reclaimableBytes: 0,
      lastActivityAt: null as number | null,
      partial: false,
    };
    // Count multi-link inodes once, and reclaimable only if every link is
    // inside this walk.
    const linked = new Map<
      string,
      { nlink: number; seen: number; allocated: number; own: number }
    >();
    const add = (entry: NativeFs.Entry<NativeFs.LstatEntry>) => {
      if (NativeFs.isFailed(entry)) {
        total.partial = true;
        return;
      }
      const kind = entry.mode & NativeFs.S_IFMT;
      const allocated = entry.blocks * 512;
      if (kind === NativeFs.S_IFDIR) {
        total.bytes += allocated;
        total.reclaimableBytes += allocated;
        return;
      }
      if (kind !== NativeFs.S_IFREG && kind !== NativeFs.S_IFLNK) return;
      if (kind === NativeFs.S_IFREG) {
        const mtime =
          entry.mtimeSec * 1000 + Math.floor(entry.mtimeNsec / 1_000_000);
        if (
          (total.lastActivityAt === null || mtime > total.lastActivityAt) &&
          countsAsActivity(entry.path)
        ) {
          total.lastActivityAt = mtime;
        }
      }
      const own = ownBytes(allocated, entry.privateBytes);
      if (entry.nlink > 1) {
        const key = `${entry.dev}:${entry.ino}`;
        const inode = linked.get(key) ?? {
          nlink: entry.nlink,
          seen: 0,
          allocated,
          own,
        };
        inode.seen++;
        linked.set(key, inode);
        return;
      }
      total.bytes += allocated;
      total.reclaimableBytes += own;
    };

    yield* walks.withPermit(
      nativeFs.lstat({ root: base, private: true, skip }).pipe(
        Stream.runForEach((entry) => Effect.sync(() => add(entry))),
        Effect.catch(() => Effect.sync(() => void (total.partial = true))),
      ),
    );
    for (const inode of linked.values()) {
      total.bytes += inode.allocated;
      if (inode.seen >= inode.nlink) total.reclaimableBytes += inode.own;
    }
    return total satisfies DiskUsage;
  });

  // Key cache by exclude list too so adding or removing nested worktrees
  // invalidates it.
  const measured = yield* keptAnswers(
    ({
      root,
      exclude,
    }: {
      readonly root: string;
      readonly exclude: ReadonlyArray<string>;
    }) => measure(root, exclude),
    "1 minute",
  );

  const diskUsage = Effect.fn("Hygiene.diskUsage")(function* (
    project: RegisteredProject,
    worktreeId: string,
  ) {
    const listed = yield* identitiesOf(project);
    const worktree = listed.find((identity) => identity.id === worktreeId);
    if (worktree === undefined) {
      return yield* new UnknownWorktreeError({ worktreeId });
    }
    // Exclude nested in-project worktrees because each is measured in its own
    // row.
    const nested = listed
      .map((identity) => identity.path)
      .filter(
        (path) => path !== worktree.path && isSameOrInside(path, worktree.path),
      )
      .toSorted();
    const usage = yield* measured.get({
      root: worktree.path,
      exclude: nested,
    });
    return { worktreeId, ...usage };
  });

  return Hygiene.of({ facts, diskUsage });
});

export const layer = Layer.effect(Hygiene, make);
