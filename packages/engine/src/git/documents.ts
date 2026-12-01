import type { CommitPicks } from "@shigomori/contracts/schemas";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { errorMessageOf } from "@shigomori/contracts/errors";

export class GitCommandError extends Schema.TaggedError<GitCommandError>()(
  "GitCommandError",
  {
    subcommand: Schema.String,
    exitCode: Schema.NullOr(Schema.Int),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return this.exitCode === null
      ? `git ${this.subcommand} did not finish.`
      : `git ${this.subcommand} exited with ${this.exitCode}.`;
  }
}

export class GitOutputTooLargeError extends Schema.TaggedError<GitOutputTooLargeError>()(
  "GitOutputTooLargeError",
  { subcommand: Schema.String, limitBytes: Schema.Int },
) {
  override get message(): string {
    return "git produced more output than the app can hold.";
  }
}

export type GitError = GitCommandError | GitOutputTooLargeError;

export { BranchNotMergedError } from "@shigomori/contracts/errors";

export class UnknownRevisionError extends Schema.TaggedError<UnknownRevisionError>()(
  "UnknownRevisionError",
  { ref: Schema.String },
) {
  override get message(): string {
    return `There is no branch or commit named ${this.ref}.`;
  }
}

export class RefUnreadable extends Schema.TaggedError<RefUnreadable>()(
  "RefUnreadable",
  { ref: Schema.String },
) {
  override get message(): string {
    return `git can't read ${this.ref}.`;
  }
}

export class GitRefusedError extends Schema.TaggedError<GitRefusedError>()(
  "GitRefusedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export class BranchMovedError extends Schema.TaggedError<BranchMovedError>()(
  "BranchMovedError",
  {},
) {
  override get message(): string {
    return "The branch has moved on since this was loaded. Reload and try again.";
  }
}

export class NoRemoteError extends Schema.TaggedError<NoRemoteError>()(
  "NoRemoteError",
  {},
) {
  override get message(): string {
    return "No git remote configured";
  }
}

export class UndoRefusedError extends Schema.TaggedError<UndoRefusedError>()(
  "UndoRefusedError",
  { reason: Schema.Literals(["off-history", "across-merge"]) },
) {
  override get message(): string {
    switch (this.reason) {
      case "off-history":
        return "That commit isn't on this branch's history.";
      case "across-merge":
        return "Can't undo across a merge commit.";
    }
  }
}

export class NestedRepositoryError extends Schema.TaggedError<NestedRepositoryError>()(
  "NestedRepositoryError",
  { paths: Schema.Array(Schema.String), count: Schema.Int },
) {
  override get message(): string {
    return `Nothing was discarded. Remove ${listed(this.paths, this.count)} by hand first: a nested git repository can't be discarded.`;
  }
}

export class CloneDestinationError extends Schema.TaggedError<CloneDestinationError>()(
  "CloneDestinationError",
  {
    path: Schema.String,
    reason: Schema.Literals(["not-a-folder", "exists"]),
  },
) {
  override get message(): string {
    return this.reason === "exists"
      ? `${this.path} already exists`
      : `${this.path} is not a folder`;
  }
}

export const stderrOf = (error: GitCommandError): string =>
  errorMessageOf(error.cause);

export const SHOWN = 3;
export const listed = (paths: readonly string[], count: number): string =>
  `${paths.join(", ")}${count > paths.length ? ` (+${count - paths.length} more)` : ""}`;

export type RunOptions = {
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly stdin?: string | undefined;
  readonly okExitCodes?: readonly number[] | undefined;
  readonly anyExit?: boolean | undefined;
  readonly deadline?: Duration.Input | undefined;
  readonly maxOutputBytes?: number | undefined;
  // Skip index.lock retries when the caller checks before each retry.
  readonly once?: boolean | undefined;
  readonly onStderr?: ((chunk: Uint8Array) => Effect.Effect<void>) | undefined;
};

export type CommitRequest = CommitPicks & {
  readonly summary?: string | undefined;
  readonly description?: string | undefined;
  readonly amend?: boolean | undefined;
};

export type UpstreamSync = {
  readonly ahead: number;
  readonly behind: number;
  readonly hasUpstream: boolean;
  readonly divergedClean: boolean;
};

export type PrimaryRelation = {
  readonly behindPrimary: number;
  readonly mergedIntoPrimary: boolean;
};

export const DISCARD_REF_PREFIX = "refs/shigomori/discards/";

// Cap concurrent read-only git spawns to avoid fork/exec thrashing.
export const SPAWN_SLOTS = Math.max(
  4,
  globalThis.navigator?.hardwareConcurrency ?? 4,
);

// Read-only probes that do not wait on remotes, so they share spawn slots.
// A status still runs a configured fsmonitor and a diff an external driver.
export const SLOTTED_SUBCOMMANDS = new Set([
  "status",
  "rev-parse",
  "rev-list",
  "log",
  "show",
  "diff",
  "ls-files",
  "ls-tree",
  "cat-file",
  "for-each-ref",
  "show-ref",
  "merge-base",
  "merge-tree",
  "write-tree",
  "hash-object",
  "check-ignore",
  "config",
  "remote",
  // worktree add runs post-checkout hooks, while worktree list does not.
  "worktree list",
]);

export const DEFAULT_MAX_OUTPUT = 10 * 1024 * 1024;

// Patches can reach tens of MB (e.g. regenerated lockfiles).
export const PATCH_MAX_OUTPUT = 64 * 1024 * 1024;

// Pin a/ and b/ via config because stash show ignores --src-prefix under
// diff.noprefix and --default-prefix requires git > 2.40.
export const PATCH_CONFIG = [
  "-c",
  "diff.noprefix=false",
  "-c",
  "diff.mnemonicPrefix=false",
  "-c",
  "diff.srcPrefix=a/",
  "-c",
  "diff.dstPrefix=b/",
] as const;

export const PATCH_FLAGS = ["--no-ext-diff", "--no-textconv"] as const;

// Chunk pathspecs to stay under Windows' 32,767-char command-line limit.
export const pathspecChunks = (paths: readonly string[]) => {
  const chunks: string[][] = [];
  let chunk: string[] = [];
  let length = 0;
  for (const path of paths) {
    if (chunk.length > 0 && length + path.length > 24_000) {
      chunks.push(chunk);
      chunk = [];
      length = 0;
    }
    chunk.push(path);
    length += path.length + 3;
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
};

// Cap stat calls on huge dirty trees.
export const CHANGE_MTIME_STATS = 64;

export const UNPUSHED_LIMIT = 1000;

export const FIRST_PARENT_LIMIT = 2000;

export const LOCAL_TIPS_LIMIT = 256;

// Empty old value for update-ref compare-and-set, which works for both SHA-1
// and SHA-256 repos.
export const ABSENT_REF = "";

export const DISCARD_SNAPSHOTS_KEPT = 40;

// Matches git's 8000-byte NUL sniff for binary detection.
export const BINARY_SNIFF_BYTES = 8000;
export const UNTRACKED_COUNT_LIMIT = 4 * 1024 * 1024;
export const UNTRACKED_COUNT_FILES = 1000;

export const encoder = new TextEncoder();
// Keep leading BOM as part of blob content.
export const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

// Strip embedded URL credentials from git error output.
export const redactUserinfo = (text: string): string =>
  text.replace(/(https?:\/\/)[^/\s'"]*@/gi, "$1");

export const identity = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect;
