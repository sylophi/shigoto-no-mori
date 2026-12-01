import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type SyncMoveRef,
  type SyncReceipt,
  type SyncSourceFate,
  type SyncTeardownSourceResult,
} from "@shigomori/contracts/modules/sync";
import type { ControlTransferResult } from "@shigomori/contracts/modules/control";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import type { HandlerContext } from "@shared/ipc/transport";
import { scriptEventNotifier } from "@host/ipc/scriptRun";
import type * as Engine from "@host/lib/Engine";
import * as Worktrees from "@host/lib/Worktrees";
import * as Moves from "@host/lib/sync/Moves";
import { messageOf } from "@shigomori/engine/errorDocument";
import { movedSourceChange } from "@shigomori/contracts/movedSource";
import {
  DeleteWorktreeResultSchema,
  type MovedSource,
} from "@shigomori/contracts/schemas";
import { type PeerReach, peerWorktreesFor } from "@host/ipc/PeerReach";
import { findProject } from "@host/lib/projects";
import {
  localSource,
  type SourceFacts,
  peerSource,
} from "@host/lib/sync/sourceLink";

class NoReceiptError extends Schema.TaggedError<NoReceiptError>()(
  "NoReceiptError",
  { pulled: Schema.Boolean },
) {
  override get message(): string {
    return this.pulled
      ? "No pull recorded for that worktree on this device. Bring it here first."
      : "No send recorded for that worktree on this device. Send it first.";
  }
}

// The receipt is kept until a teardown actually removes the source, so a
// refused or failed one can be retried.
export const teardownMoveSource = Effect.fn("Sync.teardownSource")(function* (
  move: SyncMoveRef,
  ctx: HandlerContext,
) {
  const moves = yield* Moves.Moves;
  const receipt = yield* moves.receiptOf(move);
  const pulled = move.direction === "pull";
  if (receipt === undefined) return yield* new NoReceiptError({ pulled });
  const target = {
    projectId: move.projectId,
    worktreeId: move.worktreeId,
  };
  const moved = movedOf(receipt);
  // Asked first, so a source that changed keeps its cleanup unrun. The
  // removal asks again right before its delete.
  const changed = yield* pulled
    ? Effect.scoped(
        Effect.flatMap(peerSource(move.deviceId, target), (source) =>
          sourceChangedSince(source, moved, PULLED),
        ),
      )
    : Effect.flatMap(findProject(move.projectId), (here) =>
        sourceChangedSince(localSource(here, move.worktreeId), moved, SENT),
      );
  if (changed !== undefined) {
    return { sourceRemoved: false, sourceError: changed } as const;
  }
  const result = yield* tearDown<
    PeerReach | Worktrees.Worktrees | Engine.Services
  >(receipt, pulled ? "here" : "on the other device", (force) => {
    const removal = {
      ...target,
      force,
      refuseRunningScripts: true,
      expect: moved,
    };
    return pulled
      ? peerWorktreesFor(move.deviceId).delete(removal)
      : Effect.flatMap(Worktrees.Worktrees, (worktrees) =>
          worktrees.remove(removal, scriptEventNotifier(ctx)),
        );
  });
  if (result.sourceRemoved) yield* moves.forget(move);
  return result;
});

type ChangedWords = { moved: string; changed: string; neverMoved: string };
const PULLED: ChangedWords = {
  moved: "the branch on the source device moved after it was brought here.",
  changed:
    "the source worktree changed after its uncommitted work was captured.",
  neverMoved:
    "the source worktree has uncommitted changes that were never brought here.",
};
const SENT: ChangedWords = {
  moved: "the branch moved after it was sent.",
  changed: "the worktree changed after its uncommitted work was captured.",
  neverMoved: "the worktree has uncommitted changes that were never sent.",
};

const movedOf = (receipt: SyncReceipt): MovedSource => ({
  branch: receipt.branch,
  branchTip: receipt.branchTip,
  ...(receipt.captured && receipt.captureTree !== undefined
    ? { captureTree: receipt.captureTree }
    : {}),
});

// Compared by tree hash, since capture commits are not deterministic.
const sourceChangedSince = Effect.fnUntraced(function* (
  source: SourceFacts,
  moved: MovedSource,
  words: ChangedWords,
) {
  const tip = yield* source.tip(moved.branch);
  const fresh = yield* source.capture;
  if (fresh.captured && fresh.tree === undefined) return words.changed;
  const change = movedSourceChange(moved, {
    tip,
    ...(fresh.captured && fresh.tree !== undefined
      ? { captureTree: fresh.tree }
      : {}),
  });
  return change === undefined
    ? undefined
    : change === "moved"
      ? words.moved
      : change === "changed"
        ? words.changed
        : words.neverMoved;
});

// Runs only when nothing the capture describes can be lost. Ignored files
// die with the source either way: git's pre-removal check never refuses them.
// An external source keeps its local branch, since sm rm skips branch
// deletion for externals.
const tearDown = <R>(
  moved: { captured: boolean; dirtyApplied: boolean },
  landed: "here" | "on the other device",
  remove: (force: boolean) => Effect.Effect<unknown, unknown, R>,
): Effect.Effect<SyncTeardownSourceResult, never, R> => {
  if (moved.captured && !moved.dirtyApplied) {
    return Effect.succeed({
      sourceRemoved: false,
      sourceError: `the uncommitted changes could not be applied ${landed} and only exist on the source worktree`,
    });
  }
  return Effect.gen(function* () {
    // Force only when the dirty state was captured and applied. Force also means
    // `git worktree remove --force`, which would silently destroy work a capture
    // cannot carry (submodule-only dirt captures as clean) or edits made after
    // the capture. Accepted cost: populated submodules report sourceRemoved:false
    // on clean transplants.
    const removed = yield* Schema.decodeUnknownEffect(
      DeleteWorktreeResultSchema,
    )(yield* remove(moved.captured));
    if (removed.ok) return { sourceRemoved: true };
    // ok:false means the worktree was NOT removed: a cleanup script failure
    // aborts before `git worktree remove`.
    return {
      sourceRemoved: false,
      sourceError: `cleanup failed on the source device (${removed.cleanupError.phase})`,
    };
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed({
        sourceRemoved: false,
        sourceError: messageOf(error),
      }),
    ),
  );
};

type Settle<R> = {
  readonly shelve: Effect.Effect<unknown, unknown, R>;
  readonly teardown: Effect.Effect<SyncTeardownSourceResult, unknown, R>;
};

export const sendSettle = (
  move: SyncMoveRef,
  worktree: EngineWorktrees.WorktreeIdentity,
  ctx: HandlerContext,
) => ({
  shelve: Effect.flatMap(EngineWorktrees.Worktrees, (worktrees) =>
    worktrees.setShelved(worktree, true),
  ),
  teardown: teardownMoveSource(move, ctx),
});

export const pullSettle = (move: SyncMoveRef, ctx: HandlerContext) => ({
  shelve: peerWorktreesFor(move.deviceId).setShelved({
    projectId: move.projectId,
    worktreeId: move.worktreeId,
    shelved: true,
  }),
  teardown: teardownMoveSource(move, ctx),
});

// Ignored files the files step could not bring exist only on the source, so
// a teardown asked for up front stays undone.
export const settleSource = <R>(
  fate: SyncSourceFate,
  files: ControlTransferResult["files"],
  run: Settle<R>,
): Effect.Effect<NonNullable<ControlTransferResult["source"]>, never, R> => {
  if (fate === "keep") return Effect.succeed({ fate, done: true });
  if (fate === "teardown" && files?.crossed === false) {
    return Effect.succeed({
      fate,
      done: false,
      error: `its ignored files didn't make it across${files.error ? `: ${files.error}` : ""}.`,
    });
  }
  const outcome: Effect.Effect<
    NonNullable<ControlTransferResult["source"]>,
    unknown,
    R
  > = fate === "shelve"
    ? run.shelve.pipe(Effect.as({ fate, done: true }))
    : run.teardown.pipe(
        Effect.map((result) =>
          result.sourceRemoved
            ? { fate, done: true }
            : {
                fate,
                done: false,
                error: result.sourceError ?? "its teardown was refused.",
              },
        ),
      );
  return outcome.pipe(
    Effect.catch((error) =>
      Effect.succeed({ fate, done: false, error: messageOf(error) }),
    ),
  );
};
