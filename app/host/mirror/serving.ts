import { join } from "node:path";
import { gitContract } from "@shigomori/contracts/modules/git";
import {
  type MirrorApplyGitStatePayload,
  type MirrorOpenStreamPayload,
  type MirrorWorktreePayload,
  mirrorContract,
} from "@shigomori/contracts/modules/mirror";
import type { HandlerContext } from "@shared/ipc/transport";
import { callFailureOf } from "@shigomori/contracts/errors";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import { FileSync } from "@host/fileSync/FileSync";
import { EngineChanges } from "@host/lib/Engine";
import * as HostPushes from "@host/lib/HostPushes";
import { dataDir } from "@shared/paths";
import { findProjectAndWorktree } from "@host/lib/projects";
import { attachFarEnd, requireChannels } from "@host/socket/channelStreams";
import { resetStaleSizes } from "./checkout";
import { applyGitState, readGitState, watchIndexFile } from "./gitState";
import { log } from "@shared/log";
import { MirrorError } from "./MirrorEngine";
import { MirrorLedger } from "./MirrorLedger";

const refuseHeld = (ledger: MirrorLedger["Service"], worktreeId: string) =>
  ledger.servingHeld(worktreeId)
    ? Effect.fail(
        new MirrorError({ reason: "This worktree is being deleted." }),
      )
    : Effect.void;

function servingKey(ctx: HandlerContext, channelId: string): string {
  return `${ctx.callerDeviceId ?? ""}:${channelId}`;
}

export const serveStream = Effect.fn("Mirror.serveStream")(function* (
  {
    projectId,
    worktreeId,
    channelId,
    peerWorktreeId,
    transfer,
  }: MirrorOpenStreamPayload,
  ctx: HandlerContext,
) {
  requireChannels(ctx, channelId);
  const pushes = yield* HostPushes.HostPushes;
  const ledger = yield* MirrorLedger;
  const { worktree } = yield* findProjectAndWorktree(projectId, worktreeId);
  yield* refuseHeld(ledger, worktree.id);
  const worktreePath = worktree.path;
  const closed = yield* Deferred.make<void>();
  // Keep isolated from ~/.mutagen so other installs or profiles do not collide.
  const child = yield* (yield* FileSync).serve(
    worktreePath,
    join(dataDir(), "file-sync", "serve"),
    Deferred.await(closed),
  );
  child.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8").trim();
    if (text !== "") log.warn(`[mirror] serve ${worktree.id}: ${text}`);
  });
  const key = servingKey(ctx, channelId);
  const stopChild = () => {
    Deferred.doneUnsafe(closed, Exit.void);
    child.stream.destroy();
  };
  yield* Effect.try({
    try: () =>
      attachFarEnd(ctx, channelId, child.stream, {
        onClosed: () => {
          stopChild();
          ledger.forgetServing(key);
        },
      }),
    // Destroying stdio alone will not stop the child because it runs in its own
    // process group.
    catch: (error) => {
      stopChild();
      return callFailureOf(error);
    },
  });
  // Re-check in case a delete started while the serve child was spawning.
  if (ledger.servingHeld(worktree.id)) {
    stopChild();
    return yield* refuseHeld(ledger, worktree.id);
  }
  ledger.noteServing(
    key,
    {
      channelId,
      projectId,
      worktreeId: worktree.id,
      peerDeviceId: ctx.callerDeviceId ?? "",
      ...(peerWorktreeId === undefined ? {} : { peerWorktreeId }),
      // oxlint-disable-next-line shigomori/no-wall-clock -- when serving began, for display
      since: Date.now(),
    },
    stopChild,
    transfer !== undefined,
  );
  // Keeps quit busy-prompts active while serving a transfer.
  if (transfer !== undefined) {
    yield* (yield* EngineChanges)
      .counted(
        Effect.never,
        { projectId, worktreeId: worktree.id },
        transfer === "in" ? "land" : "send",
      )
      .pipe(Effect.forkIn(child.scope));
  }
  // Peer's git-dir watcher misses index-only changes, so push them under both
  // requested and current ids.
  yield* watchIndexFile(worktreePath).pipe(
    Stream.runForEach(() =>
      Effect.gen(function* () {
        yield* pushes.publish(mirrorContract, "gitChanged", {
          projectId,
          worktreeId,
        });
        if (worktree.id !== worktreeId) {
          yield* pushes.publish(mirrorContract, "gitChanged", {
            projectId,
            worktreeId: worktree.id,
          });
        }
      }),
    ),
    Effect.ignore,
    Effect.forkIn(child.scope),
  );
});

export const servedGitState = ({
  projectId,
  worktreeId,
}: MirrorWorktreePayload) =>
  Effect.flatMap(
    findProjectAndWorktree(projectId, worktreeId),
    ({ project, worktree }) =>
      readGitState(project.path, worktree.path, worktree.id),
  );

export const applyServedGitState = ({
  projectId,
  worktreeId,
  expect,
  state,
  sweep,
}: MirrorApplyGitStatePayload) =>
  Effect.gen(function* () {
    const { project, worktree } = yield* findProjectAndWorktree(
      projectId,
      worktreeId,
    );
    yield* refuseHeld(yield* MirrorLedger, worktree.id);
    const result = yield* applyGitState(
      project,
      { id: worktree.id, path: worktree.path },
      { expect, state, sweep, copy: true },
    );
    if (result.applied) {
      yield* HostPushes.push(gitContract, "projectChanged", {
        projectId: project.id,
      });
    }
    return result;
  });

export const resetServedStaleSizes = ({
  projectId,
  worktreeId,
}: MirrorWorktreePayload) =>
  Effect.gen(function* () {
    const { worktree } = yield* findProjectAndWorktree(projectId, worktreeId);
    yield* refuseHeld(yield* MirrorLedger, worktree.id);
    yield* resetStaleSizes(worktree.path);
  });
