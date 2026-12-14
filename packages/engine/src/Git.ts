import type {
  BranchHistory,
  BranchList,
  ChangedFile,
  CommitMessage,
  CommitSummary,
  FileHunks,
  GitOperationState,
  IntegrateMethod,
  LineChange,
  MergePreview,
  StashEntry,
} from "@shigomori/contracts/schemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import { canonicalPath } from "./canonicalPath.ts";
import type { CheckoutConfig } from "./gitIndex.ts";
import type { BranchRefs, WorktreeEntry } from "./gitParse.ts";
import { makeRunning } from "./git/running.ts";
import { makeWorktreeVerbs } from "./git/worktreeVerbs.ts";
import { makeWorkingTree } from "./git/workingTree.ts";
import { makeHistory } from "./git/history.ts";
import { makeRefs } from "./git/refs.ts";
import { makeBranches } from "./git/branches.ts";
import { makeRemote } from "./git/remote.ts";
import { makeGitIndex } from "./git/gitIndex.ts";
import { makeDiffs } from "./git/diffs.ts";
import { makeRepositories } from "./git/repositories.ts";
import { makeOperation } from "./git/operation.ts";
import { makeHunks } from "./git/hunks.ts";
import { makeCommit } from "./git/commit.ts";
import { makeStash } from "./git/stash.ts";
import { makeMerging } from "./git/merging.ts";
import { makeRewriting } from "./git/rewriting.ts";
import type { SyncConflictsError } from "@shigomori/contracts/errors";
import type { CloneProgress } from "@shigomori/contracts/modules/projects";
import {
  type BranchMovedError,
  BranchNotMergedError,
  CloneDestinationError,
  type CommitRequest,
  type GitError,
  type GitOutputTooLargeError,
  type GitRefusedError,
  NestedRepositoryError,
  NoRemoteError,
  type PrimaryRelation,
  type RunOptions,
  type RefUnreadable,
  UndoRefusedError,
  type UnknownRevisionError,
  type UpstreamSync,
} from "./git/documents.ts";
export {
  GitRefusedError,
  BranchNotMergedError,
  GitCommandError,
  RefUnreadable,
  pathspecChunks,
  ABSENT_REF,
  stderrOf,
} from "./git/documents.ts";
export type { GitError, UpstreamSync } from "./git/documents.ts";

export const commonDirOf = (projectPath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dotGit = path.join(projectPath, ".git");
    const stat = yield* fs.stat(dotGit).pipe(Effect.option);
    if (Option.isNone(stat)) return null;
    if (stat.value.type === "Directory") return dotGit;
    if (stat.value.type !== "File") return null;
    const text = yield* fs.readFileString(dotGit).pipe(Effect.option);
    if (Option.isNone(text)) return null;
    const found = /^gitdir:\s*(.+)$/m.exec(text.value)?.[1]?.trim();
    if (found === undefined) return null;
    const pointed = canonicalPath(found);
    const gitDir = path.isAbsolute(pointed)
      ? pointed
      : path.resolve(projectPath, pointed);
    const common = yield* fs
      .readFileString(path.join(gitDir, "commondir"))
      .pipe(Effect.option);
    if (Option.isNone(common)) return gitDir;
    const dir = canonicalPath(common.value.trim());
    return path.isAbsolute(dir) ? dir : path.resolve(gitDir, dir);
  });

export class Git extends Context.Service<
  Git,
  {
    readonly run: (
      cwd: string,
      args: readonly string[],
      options?: RunOptions,
    ) => Effect.Effect<string, GitError>;
    readonly gitPath: (
      cwd: string,
      name: string,
    ) => Effect.Effect<string, GitError>;
    readonly runLenient: (
      cwd: string,
      args: readonly string[],
      options?: RunOptions,
    ) => Effect.Effect<string, GitOutputTooLargeError>;
    readonly refreshIndex: (
      worktree: string,
    ) => Effect.Effect<string, GitOutputTooLargeError>;
    readonly isRepo: (path: string) => Effect.Effect<boolean>;
    readonly withIndexLock: <A, E, R>(
      worktree: string,
      task: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    readonly locate: (dir: string) => Effect.Effect<
      Option.Option<{
        readonly toplevel: string;
        readonly commonDir: string;
        readonly primaryPath: string;
      }>
    >;

    readonly adminDirOf: (
      worktreePath: string,
    ) => Effect.Effect<Option.Option<string>>;
    readonly listWorktrees: (
      repo: string,
    ) => Effect.Effect<WorktreeEntry[], GitError>;
    readonly addWorktree: (input: {
      readonly repo: string;
      readonly path: string;
      readonly branch: string;
      readonly base?: string | undefined;
      readonly noCheckout?: boolean | undefined;
      readonly config?: Readonly<Record<string, string>> | undefined;
    }) => Effect.Effect<void, GitError>;
    readonly checkoutConfig: (
      checkout: string,
    ) => Effect.Effect<CheckoutConfig, GitError>;
    readonly setWorktreeConfig: (
      worktree: string,
      entries: Readonly<Record<string, string>>,
    ) => Effect.Effect<void, GitError>;
    readonly checkoutWorktree: (input: {
      readonly repo: string;
      readonly path: string;
      readonly ref: string;
      readonly remotes?: readonly string[] | undefined;
      readonly noCheckout?: boolean | undefined;
      readonly force?: boolean | undefined;
      readonly config?: Readonly<Record<string, string>> | undefined;
    }) => Effect.Effect<void, GitError>;
    readonly removeWorktree: (input: {
      readonly repo: string;
      readonly path: string;
      readonly force: boolean;
    }) => Effect.Effect<void, GitError>;
    readonly pruneWorktrees: (repo: string) => Effect.Effect<void, GitError>;
    readonly appendExcludes: (
      repo: string,
      paths: ReadonlyArray<string>,
    ) => Effect.Effect<void>;

    readonly changedFiles: (
      worktree: string,
    ) => Effect.Effect<ChangedFile[], GitError>;
    readonly changes: (
      worktree: string,
    ) => Effect.Effect<ChangedFile[], GitError>;
    readonly workingTreeChanges: (
      worktree: string,
    ) => Effect.Effect<{ count: number; lastChangeAt: number }, GitError>;
    readonly changedCount: (
      worktree: string,
    ) => Effect.Effect<number, GitError>;

    readonly aheadBehind: (
      worktree: string,
      ref: string,
    ) => Effect.Effect<Option.Option<{ ahead: number; behind: number }>>;
    readonly upstreamSync: (worktree: string) => Effect.Effect<UpstreamSync>;
    readonly unpushedCount: (
      worktree: string,
    ) => Effect.Effect<Option.Option<number>>;
    readonly listCommits: (
      worktree: string,
      page: {
        readonly skip: number;
        readonly count: number;
        readonly query?: string | undefined;
        readonly from?: string | undefined;
      },
    ) => Effect.Effect<CommitSummary[]>;
    readonly readBranchHistory: (
      worktree: string,
      opts: { readonly base: string | undefined; readonly count: number },
    ) => Effect.Effect<BranchHistory, GitError>;
    readonly firstParentChain: (
      repo: string,
      ref: string,
    ) => Effect.Effect<Option.Option<ReadonlySet<string>>>;
    readonly primaryRelation: (input: {
      readonly worktree: string;
      readonly primaryRef: string;
      readonly chain: Effect.Effect<Option.Option<ReadonlySet<string>>>;
      readonly head?: string;
    }) => Effect.Effect<Option.Option<PrimaryRelation>>;
    readonly readCommitMessage: (
      worktree: string,
      hash: string,
    ) => Effect.Effect<CommitMessage, GitError>;
    readonly readAuthorEmail: (
      worktree: string,
      hash: string,
    ) => Effect.Effect<string, GitError>;

    readonly refTip: (
      cwd: string,
      ref: string,
    ) => Effect.Effect<Option.Option<string>>;
    readonly verifyRev: (
      cwd: string,
      rev: string,
    ) => Effect.Effect<string, GitError>;
    readonly readRef: (
      cwd: string,
      ref: string,
    ) => Effect.Effect<Option.Option<string>, GitError | RefUnreadable>;
    readonly treeOf: (
      cwd: string,
      commit: string,
    ) => Effect.Effect<string, GitError>;
    readonly hasObject: (cwd: string, object: string) => Effect.Effect<boolean>;
    readonly hasCommit: (cwd: string, commit: string) => Effect.Effect<boolean>;
    readonly isAncestor: (
      cwd: string,
      ancestor: string,
      descendant: string,
    ) => Effect.Effect<boolean, GitError>;
    readonly countCommits: (
      cwd: string,
      revs: readonly string[],
      flags?: readonly string[],
    ) => Effect.Effect<number, GitError>;
    // Compare-and-set when expected is given (use ABSENT_REF to require
    // absence).
    readonly updateRef: (input: {
      readonly repo: string;
      readonly ref: string;
      readonly commit: string;
      readonly expected?: string | undefined;
    }) => Effect.Effect<void, GitError>;
    readonly deleteRef: (
      repo: string,
      ref: string,
      expected?: string,
    ) => Effect.Effect<void, GitError>;
    readonly localBranchTips: (
      repo: string,
    ) => Effect.Effect<string[], GitError>;
    readonly snapshotRemoteRefs: (
      repo: string,
    ) => Effect.Effect<string, GitError>;
    readonly refTips: (repo: string) => Effect.Effect<
      ReadonlyMap<
        string,
        {
          readonly tip: string;
          readonly upstream: string;
          readonly symref: string;
        }
      >,
      GitError
    >;
    readonly worktreeConfigOn: (
      repo: string,
    ) => Effect.Effect<boolean, GitError>;

    readonly listRemotes: (repo: string) => Effect.Effect<string[]>;
    // Resolved with url.insteadOf.
    readonly listRemoteEntries: (
      repo: string,
    ) => Effect.Effect<{ name: string; url: string }[]>;
    // Raw configured URLs without url.insteadOf, for sharing with other
    // machines.
    readonly listConfiguredRemoteEntries: (
      repo: string,
    ) => Effect.Effect<{ name: string; url: string }[]>;
    readonly branchRefs: (repo: string) => Effect.Effect<BranchRefs, GitError>;
    readonly listBranches: (
      repo: string,
    ) => Effect.Effect<BranchList, GitError>;
    readonly localBranchExists: (
      repo: string,
      branch: string,
    ) => Effect.Effect<boolean>;
    readonly remoteRefExists: (
      repo: string,
      ref: string,
    ) => Effect.Effect<boolean>;
    readonly resolvePrimaryRef: (
      repo: string,
      override?: string,
      remotes?: readonly string[],
      refs?: BranchRefs,
    ) => Effect.Effect<Option.Option<string>>;
    readonly resolveDefaultBranch: (
      repo: string,
      override?: string,
    ) => Effect.Effect<Option.Option<string>>;
    readonly branchBases: (
      repo: string,
    ) => Effect.Effect<ReadonlyMap<string, string>>;
    readonly setBranchBase: (
      repo: string,
      branch: string,
      base: string | null,
    ) => Effect.Effect<void, GitError>;
    readonly resolveCheckoutRef: (
      repo: string,
      ref: string,
      remotes?: readonly string[],
    ) => Effect.Effect<{ target: string; track: Option.Option<string> }>;
    readonly checkoutBranch: (
      worktree: string,
      branch: string,
      remotes?: readonly string[],
    ) => Effect.Effect<void, GitError>;
    readonly checkoutNewBranch: (
      worktree: string,
      name: string,
    ) => Effect.Effect<void, GitError>;
    readonly createBranch: (input: {
      readonly repo: string;
      readonly name: string;
      readonly base?: string | undefined;
    }) => Effect.Effect<void, GitError>;
    readonly renameCurrentBranch: (
      worktree: string,
      name: string,
    ) => Effect.Effect<void, GitError>;
    readonly renameBranch: (input: {
      readonly repo: string;
      readonly from: string;
      readonly to: string;
    }) => Effect.Effect<void, GitError>;
    readonly deleteBranch: (input: {
      readonly repo: string;
      readonly name: string;
      readonly at?: string | undefined;
    }) => Effect.Effect<
      void,
      GitError | BranchNotMergedError | BranchMovedError
    >;
    readonly listIgnoredPaths: (
      repo: string,
    ) => Effect.Effect<string[], GitError>;
    readonly listIgnoredRepos: (
      repo: string,
    ) => Effect.Effect<string[], GitError>;
    readonly listUntrackedMatching: (
      repo: string,
      excludeFile: string,
    ) => Effect.Effect<string[], GitError>;
    readonly listIgnoreRules: (worktree: string) => Effect.Effect<string[]>;

    readonly fetchAll: (repo: string) => Effect.Effect<void, GitError>;
    readonly push: (worktree: string) => Effect.Effect<void, GitError>;
    readonly pushForceWithLease: (
      worktree: string,
    ) => Effect.Effect<void, GitError>;
    readonly pullFastForward: (
      worktree: string,
    ) => Effect.Effect<void, GitError>;
    readonly fastForwardToUpstream: (
      worktree: string,
    ) => Effect.Effect<void, GitError>;
    readonly overwriteFromUpstream: (
      worktree: string,
    ) => Effect.Effect<
      void,
      | GitError
      | GitRefusedError
      | BranchMovedError
      | UnknownRevisionError
      | PlatformError.PlatformError
    >;
    readonly hasUncommittedOrUntracked: (
      worktree: string,
    ) => Effect.Effect<boolean, GitError>;
    readonly publish: (input: {
      readonly worktree: string;
      readonly repo: string;
    }) => Effect.Effect<void, GitError | NoRemoteError>;
    readonly pullRebaseOrMergeAndPush: (
      worktree: string,
    ) => Effect.Effect<void, GitError | SyncConflictsError | GitRefusedError>;
    readonly syncWithPrimary: (input: {
      readonly worktree: string;
      readonly repo: string;
      readonly primaryRef: string;
    }) => Effect.Effect<void, GitError | SyncConflictsError | GitRefusedError>;
    readonly mergeUpstreamKeepingConflicts: (
      worktree: string,
    ) => Effect.Effect<
      boolean,
      GitError | GitRefusedError | PlatformError.PlatformError
    >;
    readonly mergePrimaryKeepingConflicts: (input: {
      readonly worktree: string;
      readonly repo: string;
      readonly primaryRef: string;
    }) => Effect.Effect<
      boolean,
      GitError | GitRefusedError | PlatformError.PlatformError
    >;

    readonly readMergePreview: (
      worktree: string,
      ref: string,
      countsOnly?: boolean,
    ) => Effect.Effect<MergePreview, GitError | UnknownRevisionError>;
    readonly mergeBranch: (input: {
      readonly worktree: string;
      readonly ref: string;
      readonly method: IntegrateMethod;
      readonly message?: string | undefined;
    }) => Effect.Effect<
      boolean,
      | GitError
      | GitRefusedError
      | UnknownRevisionError
      | PlatformError.PlatformError
    >;
    readonly revertCommit: (
      worktree: string,
      hash: string,
    ) => Effect.Effect<
      void,
      GitError | GitRefusedError | PlatformError.PlatformError
    >;
    readonly cherryPickCommit: (
      worktree: string,
      hash: string,
    ) => Effect.Effect<
      void,
      GitError | GitRefusedError | PlatformError.PlatformError
    >;
    readonly rewordCommit: (input: {
      readonly worktree: string;
      readonly hash: string;
      readonly summary: string;
      readonly description?: string | undefined;
      readonly expectHead: string;
    }) => Effect.Effect<
      void,
      | GitError
      | GitRefusedError
      | BranchMovedError
      | PlatformError.PlatformError
    >;
    readonly squashIntoParent: (
      worktree: string,
      hash: string,
      expectHead: string,
    ) => Effect.Effect<
      void,
      | GitError
      | GitRefusedError
      | BranchMovedError
      | PlatformError.PlatformError
    >;
    readonly checkDestination: (
      parentDir: string,
      name: string,
    ) => Effect.Effect<
      string,
      CloneDestinationError | PlatformError.PlatformError
    >;
    readonly clone: (input: {
      readonly url: string;
      readonly parentDir: string;
      readonly name: string;
      readonly config?: ReadonlyArray<readonly [string, string]> | undefined;
      readonly onProgress?:
        | ((progress: CloneProgress) => Effect.Effect<void>)
        | undefined;
    }) => Effect.Effect<
      string,
      GitError | CloneDestinationError | PlatformError.PlatformError
    >;
    readonly createRepository: (
      parentDir: string,
      name: string,
    ) => Effect.Effect<
      string,
      GitError | CloneDestinationError | PlatformError.PlatformError
    >;

    readonly gitDir: (worktree: string) => Effect.Effect<string, GitError>;
    readonly rebasingBranch: (gitDir: string) => Effect.Effect<string | null>;
    readonly operationInProgress: (
      gitDir: string,
    ) => Effect.Effect<string | null>;
    readonly readOperation: (
      worktree: string,
    ) => Effect.Effect<
      GitOperationState,
      GitError | PlatformError.PlatformError
    >;
    readonly continueOperation: (
      worktree: string,
    ) => Effect.Effect<
      void,
      GitError | GitRefusedError | PlatformError.PlatformError
    >;
    readonly abortOperation: (
      worktree: string,
    ) => Effect.Effect<
      void,
      GitError | GitRefusedError | PlatformError.PlatformError
    >;
    readonly resolveConflict: (input: {
      readonly worktree: string;
      readonly path: string;
      readonly side: "mine" | "theirs" | "as-is";
    }) => Effect.Effect<void, GitError>;

    readonly resetSoft: (input: {
      readonly worktree: string;
      readonly target: string;
      readonly expectHead?: string | undefined;
    }) => Effect.Effect<
      string,
      | GitError
      | UndoRefusedError
      | BranchMovedError
      | GitRefusedError
      | PlatformError.PlatformError
    >;
    readonly resetHard: (input: {
      readonly worktree: string;
      readonly ref: string;
      readonly expectHead?: string | undefined;
      readonly restore?: string | undefined;
    }) => Effect.Effect<
      { previousHead: string; head: string; snapshot: string | null },
      | GitError
      | GitRefusedError
      | BranchMovedError
      | UnknownRevisionError
      | PlatformError.PlatformError
    >;
    readonly discard: (input: {
      readonly worktree: string;
      readonly paths: readonly string[];
    }) => Effect.Effect<string, GitError | NestedRepositoryError>;
    readonly restoreDiscard: (input: {
      readonly worktree: string;
      readonly snapshot: string;
    }) => Effect.Effect<void, GitError | PlatformError.PlatformError>;

    readonly readHunks: (
      worktree: string,
      path: string,
    ) => Effect.Effect<FileHunks, GitError | PlatformError.PlatformError>;
    readonly discardHunks: (input: {
      readonly worktree: string;
      readonly path: string;
      readonly changes: readonly LineChange[];
    }) => Effect.Effect<
      string,
      GitError | GitRefusedError | PlatformError.PlatformError
    >;
    readonly commitPicks: (
      worktree: string,
      message: CommitRequest,
    ) => Effect.Effect<
      string,
      GitError | GitRefusedError | PlatformError.PlatformError
    >;
    readonly listStashes: (
      worktree: string,
      branch: string,
    ) => Effect.Effect<StashEntry[], GitError>;
    readonly stashChanges: (
      worktree: string,
      message: string | undefined,
    ) => Effect.Effect<void, GitError | GitRefusedError>;
    readonly applyStash: (input: {
      readonly worktree: string;
      readonly hash: string;
      readonly drop: boolean;
    }) => Effect.Effect<void, GitError | GitRefusedError>;
    readonly dropStash: (
      worktree: string,
      hash: string,
    ) => Effect.Effect<void, GitError | GitRefusedError>;
    readonly restoreStash: (input: {
      readonly worktree: string;
      readonly branch: string;
      readonly hash: string;
      readonly message: string;
      readonly named: boolean;
    }) => Effect.Effect<void, GitError>;
    readonly readStashDiff: (
      worktree: string,
      hash: string,
    ) => Effect.Effect<string, GitError | GitRefusedError>;

    readonly fileDiff: (input: {
      readonly worktree: string;
      readonly paths: readonly string[];
      readonly untracked: boolean;
    }) => Effect.Effect<string, GitError>;
    readonly readBlob: (input: {
      readonly repo: string;
      readonly oid: string;
      readonly maxBytes: number;
    }) => Effect.Effect<
      Option.Option<{
        readonly size: number;
        readonly bytes: Uint8Array | undefined;
      }>,
      GitError
    >;
    readonly isWorkingTreeBlob: (input: {
      readonly worktree: string;
      readonly oid: string;
      readonly path: string;
      readonly maxBytes: number;
    }) => Effect.Effect<boolean>;
    readonly commitDiff: (
      worktree: string,
      hash: string,
    ) => Effect.Effect<string, GitError>;
    readonly mergeBaseDiff: (input: {
      readonly repo: string;
      readonly base: string;
      readonly head: string;
    }) => Effect.Effect<string, GitError>;
    readonly branchDiff: (input: {
      readonly worktree: string;
      readonly base: string;
    }) => Effect.Effect<string, GitError>;
  }
>()("sm/engine/Git") {}

const make = Effect.gen(function* () {
  const running = yield* makeRunning;
  const worktreeVerbs = yield* makeWorktreeVerbs({ running });
  const workingTree = yield* makeWorkingTree({ running });
  const refs = yield* makeRefs({ running });
  const history = yield* makeHistory({ running, refs });
  const branches = yield* makeBranches({ running, worktreeVerbs });
  const operation = yield* makeOperation({ running });
  const gitIndex = yield* makeGitIndex({
    running,
    refs,
    operation,
    workingTree,
  });
  const merging = yield* makeMerging({ running, refs, operation });
  const rewriting = yield* makeRewriting({ running, refs, operation });
  const remote = yield* makeRemote({
    running,
    worktreeVerbs,
    refs,
    operation,
    gitIndex,
    merging,
  });
  const diffs = yield* makeDiffs({ running });
  const repositories = yield* makeRepositories({ running });
  const hunks = yield* makeHunks({ running, gitIndex });
  const commit = yield* makeCommit({ running, hunks });
  const stash = yield* makeStash({ running, operation });
  return Git.of({
    ...running,
    ...repositories,
    ...worktreeVerbs,
    ...workingTree,
    ...history,
    ...refs,
    ...branches,
    ...remote,
    ...merging,
    ...rewriting,
    ...operation,
    ...gitIndex,
    ...hunks,
    ...commit,
    ...stash,
    ...diffs,
  });
});

export const layer = Layer.effect(Git, make);
