import {
  SYNC_IGNORED_PATHS_LIMIT,
  type syncContract,
} from "@shigomori/contracts/modules/sync";
import type { HandlerContext } from "@shared/ipc/transport";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as Git from "@shigomori/engine/Git";
import * as Worktrees from "@host/lib/Worktrees";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { findProject, findWorktreePath } from "@host/lib/projects";
import * as MoveQueue from "@host/lib/sync/MoveQueue";
import {
  attachLinkFarEnd,
  linkSource,
  serveOpened,
} from "@host/lib/sync/sourceLink";
import type { HostServices } from "@host/process/services";
import { cloneDestination } from "@host/lib/sync/cloneFromPeer";
import { landForSender } from "@host/lib/sync/landing";
import { transfer } from "@host/lib/sync/transfer";
import { asEvents } from "@shared/transferEvents";
import { worktreeNotifiers } from "@host/ipc/worktreeNotifiers";
import { teardownMoveSource } from "@host/lib/sync/receipts";

export const syncViews: ViewHandlers<
  typeof syncContract,
  HostServices,
  [HandlerContext]
> = {
  queued: () =>
    Stream.unwrap(Effect.map(MoveQueue.MoveQueue, (queue) => queue.watch)),
  receiveWorktree: landForSender,
  transfer: (move, ctx) =>
    asEvents((progress) => transfer(move, progress, worktreeNotifiers(ctx))),
};

export const syncHandlers = {
  hasCommits: ({ projectId, commits }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      const git = yield* Git.Git;
      const present = yield* Effect.filter(
        commits,
        (commit) => git.hasCommit(project.path, commit),
        { concurrency: 8 },
      );
      return { present };
    }),

  worktreeFolder: ({ relative, ruleIgnored, ...input }) =>
    Effect.flatMap(
      Effect.all([findWorktreePath(input), Worktrees.Worktrees]),
      ([path, worktrees]) =>
        worktrees.worktreeFolder(path, relative, ruleIgnored),
    ),

  ignoredPaths: (input) =>
    Effect.flatMap(
      Effect.all([findWorktreePath(input), Worktrees.Worktrees, Git.Git]),
      ([path, worktrees, git]) =>
        Effect.map(
          Effect.all(
            [worktrees.ignoredPaths(path), git.listIgnoreRules(path)],
            { concurrency: 2 },
          ),
          ([paths, patterns]) => ({
            paths: paths.slice(0, SYNC_IGNORED_PATHS_LIMIT),
            total: paths.length,
            patterns,
          }),
        ),
    ),

  // Read fresh instead of cached picker data so tear-down never drops a new
  // ignored file.
  allIgnoredPaths: (input) =>
    Effect.flatMap(
      Effect.all([findWorktreePath(input), Git.Git]),
      ([path, git]) => git.listIgnoredPaths(path),
    ),

  ignoredRepos: (input) =>
    Effect.flatMap(
      Effect.all([findWorktreePath(input), Git.Git]),
      ([path, git]) => git.listIgnoredRepos(path),
    ),

  cloneDestination: ({ cloneInto, identity }) =>
    cloneDestination(cloneInto, identity),

  openSource: (input, ctx) => serveOpened(ctx, input),

  receiveBundle: ({ projectId, refs, haves, channelId }, ctx) =>
    Effect.gen(function* () {
      const link = attachLinkFarEnd(ctx, channelId);
      const into = yield* findProject(projectId).pipe(
        Effect.tapError(() => Effect.sync(() => link.reset())),
      );
      return yield* Effect.scoped(
        Effect.flatMap(linkSource(link), (source) =>
          source.fetch({ refs, haves, into }),
        ),
      );
    }),

  queueMove: (move) =>
    Effect.flatMap(MoveQueue.MoveQueue, (queue) => queue.queue(move)),
  dropQueuedMove: (ref) =>
    Effect.flatMap(MoveQueue.MoveQueue, (queue) => queue.drop(ref)),

  teardownSource: teardownMoveSource,
} satisfies EffectHandlers<typeof syncContract, HandlerContext, HostServices>;
