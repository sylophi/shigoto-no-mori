// The one run of a transfer, whoever asked: a window, the terminal, or the
// queue. The source is read as it is when the run starts.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { pullWorktreeName } from "@shigomori/contracts/git/branches";
import {
  type IgnoreSelection,
  needsIgnoredList,
  resolveIgnores,
  selectionOfPreset,
} from "@shigomori/contracts/leaveOutRule";
import type { ControlTransferResult } from "@shigomori/contracts/modules/control";
import type {
  SyncPullWorktreeResult,
  SyncQueueMovePayload,
} from "@shigomori/contracts/modules/sync";
import * as Git from "@shigomori/engine/Git";
import { peerSyncFor, peerWorktree } from "@host/ipc/PeerReach";
import { findProjectAndWorktree } from "@host/lib/projects";
import { startMirrorFrom, startMirrorTo } from "@host/mirror/sessions";
import type { LandingNotifiers } from "./landing";
import { type MoveProgress, pullWorktree, sendWorktree } from "./move";
import { pullSettle, sendSettle, settleSource } from "./receipts";

class SourceChangedError extends Schema.TaggedError<SourceChangedError>()(
  "SourceChangedError",
  { gone: Schema.Boolean },
) {
  override get message(): string {
    return this.gone
      ? "The worktree is no longer on the other device."
      : "The worktree is on another branch now.";
  }
}

// A mirror start answers with its session, a transplant with what became of
// its source.
export type Transferred = SyncPullWorktreeResult &
  Pick<ControlTransferResult, "session" | "source"> & {
    readonly crlfScripts?: boolean;
  };

const choiceOf = (
  move: SyncQueueMovePayload,
  selection: IgnoreSelection,
  patterns: readonly string[],
) => ({
  ...resolveIgnores(selection, { paths: [], total: 0, patterns }),
  runSetup: move.runSetup,
  ...(move.cloneInto === undefined ? {} : { cloneInto: move.cloneInto }),
});

const settled = <R>(
  move: SyncQueueMovePayload,
  result: SyncPullWorktreeResult,
  settle: Parameters<typeof settleSource<R>>[2],
) =>
  Effect.map(
    settleSource(move.source ?? "keep", result.files, settle),
    (source) => ({ ...result, source }),
  );

const send = Effect.fnUntraced(function* (
  move: SyncQueueMovePayload,
  selection: IgnoreSelection,
  progress: MoveProgress,
) {
  const { project, worktree } = yield* findProjectAndWorktree(
    move.projectId,
    move.worktreeId,
  );
  if (worktree.branch !== move.branch) {
    return yield* new SourceChangedError({ gone: false });
  }
  const patterns = needsIgnoredList(selection)
    ? yield* (yield* Git.Git).listIgnoreRules(worktree.path)
    : [];
  const payload = {
    targetDeviceId: move.deviceId,
    projectId: project.id,
    worktreeId: worktree.id,
    ...choiceOf(move, selection, patterns),
  };
  if (move.kind === "mirror") return yield* startMirrorTo(payload, progress);
  const { result } = yield* sendWorktree(payload, progress);
  return yield* settled(move, result, sendSettle(move, worktree));
});

const pull = Effect.fnUntraced(function* (
  move: SyncQueueMovePayload,
  selection: IgnoreSelection,
  progress: MoveProgress,
  notify: LandingNotifiers | undefined,
) {
  const source = yield* peerWorktree(
    move.deviceId,
    move.projectId,
    move.worktreeId,
  );
  if (source?.branch !== move.branch) {
    return yield* new SourceChangedError({ gone: source === undefined });
  }
  const patterns = needsIgnoredList(selection)
    ? (yield* peerSyncFor(move.deviceId).ignoredPaths({
        projectId: move.projectId,
        worktreeId: move.worktreeId,
      })).patterns
    : [];
  const from = {
    sourceDeviceId: move.deviceId,
    sourceProjectId: move.projectId,
    sourceWorktreeId: move.worktreeId,
    ...choiceOf(move, selection, patterns),
  };
  if (move.kind === "mirror") return yield* startMirrorFrom(from, progress);
  const pulled = yield* pullWorktree(
    {
      ...from,
      sourceIdentity: move.identity,
      branch: source.branch,
      worktreeName: pullWorktreeName(source),
    },
    progress,
    notify,
  );
  return yield* settled(move, pulled, pullSettle(move));
});

// `notify` is the asking window's, which shows a pull's create in its list.
export const transfer = (
  move: SyncQueueMovePayload,
  progress: MoveProgress,
  notify?: LandingNotifiers,
) => {
  const selection = selectionOfPreset(move.rule);
  return Effect.map(
    move.direction === "send"
      ? send(move, selection, progress)
      : pull(move, selection, progress, notify),
    (moved): Transferred => moved,
  );
};
