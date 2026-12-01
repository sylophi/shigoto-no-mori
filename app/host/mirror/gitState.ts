import { stat } from "node:fs/promises";
import { join } from "node:path";
import { GitOperationInProgressError } from "@shigomori/contracts/errors";
import type {
  GitApplyRefusal,
  MirrorApplyGitStateResult,
} from "@shigomori/contracts/modules/mirror";
import type { Project } from "@shigomori/contracts/schemas";
import { canonicalPath } from "@shigomori/engine/canonicalPath";
import { clauseOf, messageOf } from "@shigomori/engine/errorDocument";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Git from "@shigomori/engine/Git";
import * as Option from "effect/Option";
import { isNotFound } from "@shigomori/engine/platformErrors";
import { worktreeIdFromPath } from "@shigomori/engine/worktreeLayout";
import { untilWatchable } from "@host/lib/watchPath";
import * as ScratchIndex from "./ScratchIndex";

class GitStateError extends Schema.TaggedError<GitStateError>()(
  "GitStateError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export type GitHead = { kind: "branch"; branch: string } | { kind: "detached" };

export function sameHead(a: GitHead, b: GitHead): boolean {
  return a.kind === "branch" && b.kind === "branch"
    ? a.branch === b.branch
    : a.kind === b.kind;
}

export type GitState = {
  head: GitHead;
  tip: string;
  indexTree: string;
  // Throwaway commit carrying indexTree for bundle transfer, or null when
  // clean.
  indexCommit: string | null;
};

export type GitStateCore = Pick<GitState, "head" | "tip" | "indexTree">;

export function indexRefFor(worktreeId: string): string {
  return `refs/shigomori/index/${worktreeId}`;
}

// Pinned so carrier commits never depend on the machine's git config.
const CAPTURE_IDENT: Readonly<Record<string, string>> = {
  GIT_AUTHOR_NAME: "shigomori",
  GIT_AUTHOR_EMAIL: "shigomori@localhost",
  GIT_COMMITTER_NAME: "shigomori",
  GIT_COMMITTER_EMAIL: "shigomori@localhost",
};

type HeadFacts = {
  head: GitHead;
  tip: string;
  headTree: string;
  gitDir: string;
  operation: string | null;
};

const readHeadFacts = Effect.fnUntraced(function* (worktreePath: string) {
  const out = yield* (yield* Git.Git)
    .run(worktreePath, [
      "rev-parse",
      "HEAD",
      "HEAD^{tree}",
      "--symbolic-full-name",
      "HEAD",
      "--absolute-git-dir",
    ])
    .pipe(
      Effect.mapError(
        (error) =>
          new GitStateError({
            reason: `the worktree has no commits yet (${clauseOf(error)})`,
          }),
      ),
    );
  const [tip = "", headTree = "", ref = "", absoluteGitDir = ""] = out
    .split("\n")
    .map((line) => line.trim());
  const gitDir = canonicalPath(absoluteGitDir);
  if (tip === "" || headTree === "" || gitDir === "") {
    return yield* new GitStateError({
      reason: "the worktree has no commits yet",
    });
  }
  const head: GitHead = ref.startsWith("refs/heads/")
    ? { kind: "branch", branch: ref.slice("refs/heads/".length) }
    : { kind: "detached" };
  return {
    head,
    tip,
    headTree,
    gitDir,
    operation: yield* (yield* Git.Git).operationInProgress(gitDir),
  } satisfies HeadFacts;
});

// Key index cache on size, mtime, ctime, and inode: same-tick same-size
// rewrites change inode (git atomic rename) or ctime.
type IndexIdentity = {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
  ino: number;
};
type IndexSnapshot = IndexIdentity & { tree: string };

function sameIdentity(a: IndexIdentity, b: IndexIdentity): boolean {
  return (
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.ctimeMs === b.ctimeMs &&
    a.ino === b.ino
  );
}
const indexSnapshots = new Map<string, IndexSnapshot>();

// write-tree runs on a scratch copy so it never touches the real index or
// echoes to watchers. Callers serialize per worktree to avoid tearing the
// scratch file.
const copyIndexToScratch = Effect.fnUntraced(function* (
  worktreePath: string,
  indexPath: string,
) {
  const scratch = yield* ScratchIndex.ScratchIndex;
  const fs = yield* FileSystem.FileSystem;
  const copyInto = (dir: string) => {
    const copy = join(dir, worktreeIdFromPath(worktreePath));
    return fs.copyFile(indexPath, copy).pipe(Effect.as(copy));
  };
  return yield* copyInto(yield* scratch.dir).pipe(
    // Scratch dir may have been removed externally. Remint once and retry.
    Effect.catchIf(isNotFound, () => Effect.flatMap(scratch.remint, copyInto)),
  );
});

const indexTreeInFlight = new Map<
  string,
  Deferred.Deferred<string, GitStateError>
>();

// Coalesce concurrent index reads per worktree.
const indexTreeOf = (worktreePath: string, gitDir: string, headTree: string) =>
  Effect.suspend(() => {
    const running = indexTreeInFlight.get(worktreePath);
    if (running !== undefined) return Deferred.await(running);
    const computing = Deferred.makeUnsafe<string, GitStateError>();
    indexTreeInFlight.set(worktreePath, computing);
    return computeIndexTree(worktreePath, gitDir, headTree).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          indexTreeInFlight.delete(worktreePath);
          Deferred.doneUnsafe(computing, exit);
        }),
      ),
    );
  });

const computeIndexTree = Effect.fnUntraced(function* (
  worktreePath: string,
  gitDir: string,
  headTree: string,
) {
  const indexPath = join(gitDir, "index");
  const identity = yield* Effect.promise(() =>
    stat(indexPath).then(
      (info): IndexIdentity => ({
        size: info.size,
        mtimeMs: info.mtimeMs,
        ctimeMs: info.ctimeMs,
        ino: info.ino,
      }),
      () => null,
    ),
  );
  if (identity === null) {
    // Untouched worktrees have no index file yet and match HEAD's tree.
    indexSnapshots.delete(worktreePath);
    return headTree;
  }
  const cached = indexSnapshots.get(worktreePath);
  if (cached !== undefined && sameIdentity(cached, identity)) {
    return cached.tree;
  }
  const unsnapshotted = (error: unknown) =>
    new GitStateError({
      reason: `the index cannot be snapshotted (unresolved conflicts?): ${messageOf(error)}`,
    });
  const copy = yield* copyIndexToScratch(worktreePath, indexPath).pipe(
    Effect.mapError(unsnapshotted),
  );
  const tree = (yield* (yield* Git.Git)
    .run(worktreePath, ["write-tree"], {
      env: { GIT_INDEX_FILE: copy },
    })
    .pipe(Effect.mapError(unsnapshotted))).trim();
  indexSnapshots.set(worktreePath, { ...identity, tree });
  return tree;
});

// Check operationInProgress before write-tree because conflicted indexes cannot
// be snapshotted.
type Peek =
  | { operation: string }
  | (GitStateCore & { headTree: string; operation: null });

const peekGitState = Effect.fnUntraced(function* (worktreePath: string) {
  const facts = yield* readHeadFacts(worktreePath);
  if (facts.operation !== null) return { operation: facts.operation } as Peek;
  const indexTree = yield* indexTreeOf(
    worktreePath,
    facts.gitDir,
    facts.headTree,
  );
  return {
    head: facts.head,
    tip: facts.tip,
    indexTree,
    headTree: facts.headTree,
    operation: null,
  } as Peek;
});

// Worktrees known to have no index ref, avoiding redundant deleteRef spawns.
const carrierClean = new Set<string>();

export const readGitState = Effect.fnUntraced(function* (
  projectPath: string,
  worktreePath: string,
  worktreeId: string,
) {
  const peek = yield* peekGitState(worktreePath);
  const git = yield* Git.Git;
  if (peek.operation !== null) {
    return yield* new GitOperationInProgressError({
      operation: peek.operation,
    });
  }
  const { headTree } = peek;
  const core = { head: peek.head, tip: peek.tip, indexTree: peek.indexTree };
  const ref = indexRefFor(worktreeId);
  if (core.indexTree === headTree) {
    if (!carrierClean.has(worktreeId)) {
      yield* Effect.ignore(git.deleteRef(projectPath, ref));
      carrierClean.add(worktreeId);
    }
    return { ...core, indexCommit: null } satisfies GitState;
  }
  carrierClean.delete(worktreeId);
  const existing = yield* git.refTip(projectPath, ref);
  if (
    Option.isSome(existing) &&
    (yield* git.treeOf(projectPath, existing.value)) === core.indexTree
  ) {
    return { ...core, indexCommit: existing.value } satisfies GitState;
  }
  const commit = (yield* git.run(
    projectPath,
    [
      "commit-tree",
      core.indexTree,
      "-p",
      core.tip,
      "-m",
      "shigomori index snapshot",
    ],
    { env: CAPTURE_IDENT },
  )).trim();
  yield* git.updateRef({ repo: projectPath, ref, commit });
  return { ...core, indexCommit: commit } satisfies GitState;
});

// Tracks branches created by mirroring in the copy's git dir so switching away
// can delete them without touching pre-existing branches. Also marks mirror
// copies.
const madeBranches = Effect.fnUntraced(function* (worktreePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const file = yield* (yield* Git.Git).gitPath(
    worktreePath,
    "shigomori-mirror-branches",
  );
  const listed = yield* fs.readFileString(file).pipe(
    Effect.map((text) => text.split("\n").filter((line) => line !== "")),
    Effect.orElseSucceed(() => undefined),
  );
  return {
    listed,
    write: (branches: readonly string[]) =>
      fs.writeFileString(file, branches.map((line) => `${line}\n`).join("")),
  };
});

export const isMirrorCopy = (worktreePath: string) =>
  madeBranches(worktreePath).pipe(
    Effect.map(({ listed }) => listed !== undefined),
    Effect.orElseSucceed(() => false),
  );

export const markMirrorMade = Effect.fnUntraced(
  function* (worktreePath: string, branch: string) {
    const { listed = [], write } = yield* madeBranches(worktreePath);
    if (!listed.includes(branch)) yield* write([...listed, branch]);
  },
  (marking) => Effect.ignore(marking),
);

const dropMirrorMade = Effect.fnUntraced(
  function* (
    projectPath: string,
    worktreePath: string,
    branch: string,
    tip: string,
  ) {
    const { listed = [], write } = yield* madeBranches(worktreePath);
    if (!listed.includes(branch)) return;
    yield* (yield* Git.Git).deleteRef(projectPath, `refs/heads/${branch}`, tip);
    yield* write(listed.filter((name) => name !== branch));
  },
  (dropping) => Effect.ignore(dropping),
);

export type ApplyGitStateInput = {
  expect: GitStateCore;
  state: GitStateCore;
  sweep?: readonly string[];
  copy?: boolean;
};

// Always delete sweep refs even on refusal, otherwise a leftover
// refs/shigomori/incoming/feat blocks nested refs like .../feat/x.
export const applyGitState = (
  project: Project,
  worktree: { id: string; path: string },
  input: ApplyGitStateInput,
) =>
  applyGitStateUnswept(project, worktree, input).pipe(
    Effect.ensuring(
      Effect.forEach(
        (input.sweep ?? []).filter((ref) => ref.startsWith("refs/shigomori/")),
        (ref) =>
          Effect.ignore(
            Effect.flatMap(Git.Git, (git) => git.deleteRef(project.path, ref)),
          ),
        { concurrency: "unbounded", discard: true },
      ),
    ),
  );

const refused = (refusal: GitApplyRefusal): MirrorApplyGitStateResult => ({
  applied: false,
  refusal,
});

const applyGitStateUnswept = Effect.fnUntraced(function* (
  project: Project,
  worktree: { id: string; path: string },
  input: ApplyGitStateInput,
) {
  const current = yield* peekGitState(worktree.path);
  if (current.operation !== null) {
    return refused({
      kind: "operation-in-progress",
      operation: current.operation,
    });
  }
  if (
    current.tip !== input.expect.tip ||
    current.indexTree !== input.expect.indexTree ||
    !sameHead(current.head, input.expect.head)
  ) {
    return refused({ kind: "changed-locally" });
  }
  const { state } = input;
  const git = yield* Git.Git;
  const [tipHere, indexTreeHere] = yield* Effect.all(
    [
      git.hasCommit(project.path, state.tip),
      git.hasObject(project.path, `${state.indexTree}^{tree}`),
    ],
    { concurrency: 2 },
  );
  if (!tipHere || !indexTreeHere) return refused({ kind: "missing-objects" });

  if (state.head.kind === "branch") {
    const target = state.head.branch;
    const targetRef = `refs/heads/${target}`;
    const currentBranch =
      current.head.kind === "branch" ? current.head.branch : null;
    if (target === currentBranch) {
      if (current.tip !== state.tip) {
        yield* git.updateRef({
          repo: project.path,
          ref: targetRef,
          commit: state.tip,
          expected: current.tip,
        });
      }
    } else {
      const checkouts = yield* git.listWorktrees(project.path);
      const elsewhere = checkouts.find(
        (w) => w.branch === targetRef && w.path !== worktree.path,
      );
      if (elsewhere !== undefined) {
        return refused({
          kind: "branch-checked-out",
          branch: target,
          path: elsewhere.path,
        });
      }
      const existingTip = Option.getOrNull(
        yield* git.refTip(project.path, targetRef),
      );
      if (
        existingTip !== null &&
        existingTip !== state.tip &&
        !(yield* git.isAncestor(project.path, existingTip, state.tip))
      ) {
        return refused({ kind: "branch-ahead", branch: target });
      }
      if (existingTip !== state.tip) {
        yield* git.updateRef({
          repo: project.path,
          ref: targetRef,
          commit: state.tip,
          expected: existingTip ?? Git.ABSENT_REF,
        });
      }
      if (
        input.copy === true &&
        existingTip === null &&
        (yield* isMirrorCopy(worktree.path))
      ) {
        yield* markMirrorMade(worktree.path, target);
      }
      yield* git.run(worktree.path, ["symbolic-ref", "HEAD", targetRef]);
    }
  } else if (current.head.kind !== "detached" || current.tip !== state.tip) {
    yield* git.run(worktree.path, [
      "update-ref",
      "--no-deref",
      "--end-of-options",
      "HEAD",
      state.tip,
    ]);
  }
  if (
    input.copy === true &&
    current.head.kind === "branch" &&
    !sameHead(current.head, state.head)
  ) {
    yield* dropMirrorMade(
      project.path,
      worktree.path,
      current.head.branch,
      current.tip,
    );
  }

  // Refresh re-stats entries against already-mirrored files so unchanged ones
  // do not show as modified. A lock failure after moving refs heals on the next
  // pass.
  yield* git.withIndexLock(
    worktree.path,
    git
      .run(worktree.path, ["read-tree", state.indexTree])
      .pipe(Effect.andThen(git.refreshIndex(worktree.path))),
  );
  return { applied: true } satisfies MirrorApplyGitStateResult;
});

export const watchIndexFile = (
  worktreePath: string,
): Stream.Stream<void, Git.GitError, Git.Git | FileSystem.FileSystem> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const gitDir = yield* (yield* Git.Git).gitDir(worktreePath);
      const index = join(gitDir, "index");
      // Wait until gitDir opens promptly so a stalled volume cannot hang the
      // host.
      yield* untilWatchable(gitDir);
      const stampOf = fs.stat(index).pipe(
        Effect.map(
          (info) =>
            `${Option.getOrUndefined(info.ino)}:${Option.getOrUndefined(Option.map(info.mtime, (at) => at.getTime()))}:${info.size}`,
        ),
        Effect.catchIf(isNotFound, () => Effect.succeed("-")),
        Effect.orElseSucceed(() => null),
      );
      const seen = yield* Ref.make(yield* stampOf);
      // Suppresses poll ticks between an event and its debounced stamp update.
      const firing = yield* Ref.make(false);
      const heard = fs.watch(gitDir).pipe(
        Stream.filter((event) => event.path === "index"),
        Stream.ignore,
      );
      // Serialized ticks prevent stalled volume stats from flooding the libuv
      // thread pool.
      const beats = Stream.tick("10 seconds").pipe(
        Stream.drop(1),
        Stream.filterEffect(() =>
          Effect.gen(function* () {
            if (yield* Ref.get(firing)) return false;
            const stamp = yield* stampOf;
            const last = yield* Ref.get(seen);
            return stamp !== null && last !== null && stamp !== last;
          }),
        ),
      );
      return Stream.merge(heard, beats).pipe(
        Stream.tap(() => Ref.set(firing, true)),
        Stream.debounce("300 millis"),
        Stream.mapEffect(() =>
          Effect.gen(function* () {
            const stamp = yield* stampOf;
            if (stamp !== null) yield* Ref.set(seen, stamp);
            yield* Ref.set(firing, false);
          }),
        ),
      );
    }),
  );
