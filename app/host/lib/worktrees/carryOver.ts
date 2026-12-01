// Checkouts are listed primary first: when they disagree on whether a name
// is a file or a folder, the first one holding it decides.
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  makeIgnoreMatcher,
  normalizeRelPath,
} from "@shigomori/contracts/git/gitPaths";
import type {
  CarryOverCandidate,
  CarryOverStat,
  WorktreeIdentity,
} from "@shigomori/contracts/schemas";
import type { SyncWorktreeFolderEntry } from "@shigomori/contracts/modules/sync";
import * as Git from "@shigomori/engine/Git";
import { messageOf } from "@shigomori/engine/errorDocument";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as Engine from "../Engine";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import { findProject } from "../projects";
import { keptAnswers } from "@shigomori/engine/keptAnswers";

export type CarryOverCheckout = Pick<
  WorktreeIdentity,
  "name" | "path" | "isPrimary"
>;

function primaryFirst(
  identities: readonly WorktreeIdentity[],
  projectPath: string,
): CarryOverCheckout[] {
  const checkouts = identities.toSorted(
    (a, b) =>
      Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name),
  );
  const [first, ...rest] = checkouts;
  if (first === undefined) {
    return [{ name: "primary", path: projectPath, isPrimary: true }];
  }
  if (first.isPrimary) return checkouts;
  return [{ ...first, isPrimary: true }, ...rest];
}

// The picker re-lists on every folder step, while a checkout's ignored set
// barely changes.
const IGNORED_PATHS_TTL = Duration.seconds(10);

type IgnoredPaths = (
  checkoutPath: string,
) => Effect.Effect<string[], Git.GitError>;

function pathOf(relative: string, name: string): string {
  return relative ? `${relative}/${name}` : name;
}

export class FolderReadError extends Schema.TaggedError<FolderReadError>()(
  "FolderReadError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

const readFolderVerdicts = Effect.fnUntraced(function* (
  ignoredPaths: IgnoredPaths,
  checkoutPath: string,
  relative: string,
  ruleIgnored: boolean,
) {
  const [entries, ignored] = yield* Effect.all(
    [
      Effect.tryPromise({
        try: () =>
          readdir(join(checkoutPath, relative), { withFileTypes: true }),
        catch: (error) => new FolderReadError({ reason: messageOf(error) }),
      }),
      ignoredPaths(checkoutPath),
    ],
    { concurrency: 2 },
  );
  const byWalk = makeIgnoreMatcher(ignored);
  if (!ruleIgnored) return { entries, isIgnored: byWalk };
  const byRule = yield* ruleIgnoredFolders(
    checkoutPath,
    entries
      .filter((entry) => entry.isDirectory() && entry.name !== ".git")
      .map((entry) => pathOf(relative, entry.name))
      .filter((path) => !byWalk(path)),
  );
  return {
    entries,
    isIgnored: (path: string) => byWalk(path) || byRule.has(path),
  };
});

function foldersFirst(
  a: { name: string; isDirectory: boolean },
  b: { name: string; isDirectory: boolean },
): number {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
  return a.name.localeCompare(b.name);
}

// A name is offered as ignored only when every checkout holding it ignores
// it: a file tracked in one would collide with git's own copy at creation.
const listCarryOverCandidates = Effect.fnUntraced(function* (
  ignoredPaths: IgnoredPaths,
  checkouts: readonly CarryOverCheckout[],
  relative: string,
  { ruleIgnored = false }: { ruleIgnored?: boolean } = {},
) {
  const listed = yield* Effect.forEach(
    checkouts,
    (checkout) =>
      readFolderVerdicts(
        ignoredPaths,
        checkout.path,
        relative,
        ruleIgnored,
      ).pipe(
        Effect.map(({ entries, isIgnored }) => ({
          checkout,
          entries,
          isIgnored,
        })),
        Effect.orElseSucceed(() => null),
      ),
    { concurrency: "unbounded" },
  );
  if (listed.every((r) => r === null)) {
    return yield* new FolderReadError({
      reason: `Couldn't read ${relative || "the project root"}`,
    });
  }
  const byName = new Map<
    string,
    {
      name: string;
      isDirectory: boolean;
      ignored: boolean;
      inPrimary: boolean;
      worktrees: string[];
    }
  >();
  for (const result of listed) {
    if (!result) continue;
    for (const entry of result.entries) {
      if (entry.name === ".git") continue;
      const path = pathOf(relative, entry.name);
      let candidate = byName.get(entry.name);
      if (!candidate) {
        candidate = {
          name: entry.name,
          isDirectory: entry.isDirectory(),
          ignored: true,
          inPrimary: false,
          worktrees: [],
        };
        byName.set(entry.name, candidate);
      }
      candidate.ignored &&= result.isIgnored(path);
      if (result.checkout.isPrimary) candidate.inPrimary = true;
      else candidate.worktrees.push(result.checkout.name);
    }
  }
  return [...byName.values()].toSorted(foldersFirst) as CarryOverCandidate[];
});

// The ignored walk lists untracked paths only, so a folder holding one
// force-added file never collapses to an ignored entry. The mirror engine
// reads the rules alone and skips such a folder whole, so the picker must
// call it ignored too. Exit 1 (none match) reads as none.
const ruleIgnoredFolders = (worktreePath: string, folders: readonly string[]) =>
  Effect.map(
    Effect.flatMap(Git.Git, (git) =>
      Effect.forEach(
        Git.pathspecChunks(folders),
        (chunk) =>
          git.runLenient(worktreePath, [
            "-c",
            "core.quotePath=false",
            "check-ignore",
            "--no-index",
            "--",
            // The slash tells a directory-only rule (build/) what it is.
            ...chunk.map((folder) => `${folder}/`),
          ]),
        { concurrency: "unbounded" },
      ),
    ),
    (found) =>
      new Set(
        found.flatMap((out) =>
          out.split("\n").filter(Boolean).map(normalizeRelPath),
        ),
      ),
  );

const listWorktreeFolder = Effect.fnUntraced(function* (
  ignoredPaths: IgnoredPaths,
  worktreePath: string,
  relative: string,
  ruleIgnored: boolean,
) {
  const { entries, isIgnored } = yield* readFolderVerdicts(
    ignoredPaths,
    worktreePath,
    relative,
    ruleIgnored,
  );
  // A link to a folder is a folder to browse (pnpm's node_modules). Rule
  // verdicts are asked of real folders only: git refuses a pathspec at or past
  // a symlink.
  const listed = yield* Effect.promise(() =>
    Promise.all(
      entries
        .filter((entry) => entry.name !== ".git")
        .map(async (entry) => ({
          name: entry.name,
          isDirectory:
            entry.isDirectory() ||
            (entry.isSymbolicLink() &&
              (await stat(
                join(worktreePath, pathOf(relative, entry.name)),
              ).then(
                (target) => target.isDirectory(),
                () => false,
              ))),
        })),
    ),
  );
  return listed
    .map(({ name, isDirectory }): SyncWorktreeFolderEntry => ({
      name,
      isDirectory,
      ignored: isIgnored(pathOf(relative, name)),
    }))
    .toSorted(foldersFirst);
});

async function statPaths(
  checkouts: readonly CarryOverCheckout[],
  paths: readonly string[],
): Promise<Record<string, CarryOverStat>> {
  const stats: Record<string, CarryOverStat> = {};
  await Promise.all(
    paths.map(async (path) => {
      const found = await Promise.all(
        checkouts.map(async (checkout) => {
          try {
            const s = await stat(join(checkout.path, path));
            return { checkout, isDirectory: s.isDirectory() };
          } catch {
            return null;
          }
        }),
      );
      const hits = found.filter((h) => h !== null);
      stats[path] = {
        isDirectory: hits[0]?.isDirectory ?? false,
        inPrimary: hits.some((h) => h.checkout.isPrimary),
        worktrees: hits
          .filter((h) => !h.checkout.isPrimary)
          .map((h) => h.checkout.name),
      };
    }),
  );
  return stats;
}

export const makeCarryOver = Effect.gen(function* () {
  const context = yield* Effect.context<
    Engine.Services | ChildProcessSpawner.ChildProcessSpawner
  >();

  const git = yield* Git.Git;
  const ignored = yield* keptAnswers(git.listIgnoredPaths, IGNORED_PATHS_TTL);
  const ignoredPaths: IgnoredPaths = ignored.get;

  return {
    // A bare repo flags no identity as primary, so the first checkout stands
    // in.
    carryOverCheckouts: Effect.fn("Worktrees.carryOverCheckouts")(function* (
      projectId: string,
      projectPath: string,
    ) {
      const identities = yield* Effect.gen(function* () {
        const project = yield* findProject(projectId);
        const listing = yield* (yield* EngineWorktrees.Worktrees).identityList(
          [project],
          { primaryRef: false },
        );
        return listing.rows;
      }).pipe(
        Effect.orElseSucceed((): readonly WorktreeIdentity[] => []),
        Effect.provide(context),
      );
      return primaryFirst(identities, projectPath);
    }),
    carryOverCandidates: Effect.fn("Worktrees.carryOverCandidates")(function* (
      checkouts: readonly CarryOverCheckout[],
      relative: string,
      options?: { ruleIgnored?: boolean },
    ) {
      return yield* listCarryOverCandidates(
        ignoredPaths,
        checkouts,
        relative,
        options,
      ).pipe(Effect.provide(context));
    }),
    carryOverStats: Effect.fn("Worktrees.carryOverStats")(function* (
      checkouts: readonly CarryOverCheckout[],
      paths: readonly string[],
    ) {
      return yield* Effect.promise(() => statPaths(checkouts, paths));
    }),
    worktreeFolder: Effect.fn("Worktrees.worktreeFolder")(function* (
      worktreePath: string,
      relative: string,
      ruleIgnored: boolean,
    ) {
      return yield* listWorktreeFolder(
        ignoredPaths,
        worktreePath,
        relative,
        ruleIgnored,
      ).pipe(Effect.provide(context));
    }),
    ignoredPaths: (worktreePath: string) =>
      ignoredPaths(worktreePath).pipe(
        Effect.withSpan("Worktrees.ignoredPaths"),
      ),
  };
});
