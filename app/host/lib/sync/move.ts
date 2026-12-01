import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import {
  pullBringsIgnoredFiles,
  type SyncCheckout,
  type SyncPullWorktreePayloadSchema,
  SyncReceiveWorktreeResultSchema,
  type SyncSendWorktreePayloadSchema,
  syncContract,
} from "@shigomori/contracts/modules/sync";
import type { HandlerContext } from "@shared/ipc/transport";
import { isContractError } from "@shigomori/contracts/errors";
import { messageOf } from "@shigomori/engine/errorDocument";
import {
  pullLandingBranch,
  pullWorktreeName,
} from "@shigomori/contracts/git/branches";
import { type FilesBrought, isRealBranch } from "@shigomori/contracts/schemas";
import { carryIgnoredOnce } from "@host/mirror/oneShot";
import {
  peerSyncFor,
  peerWorktree,
  peerWorktreesFor,
} from "@host/ipc/PeerReach";
import { EngineChanges } from "@host/lib/Engine";
import * as Git from "@shigomori/engine/Git";
import * as Identity from "@shigomori/engine/Identity";
import { findProjectAndWorktree } from "@host/lib/projects";
import { followDescription } from "@host/lib/sync/worktreeDescription";
import * as Moves from "@host/lib/sync/Moves";
import {
  offer,
  peerSource,
  type ProgressFrame,
} from "@host/lib/sync/sourceLink";
import { log } from "@shared/log";
import { landWorktree, moveAttributes } from "./landing";

class MoveRefusedError extends Schema.TaggedError<MoveRefusedError>()(
  "MoveRefusedError",
  { reason: Schema.Literals(["not-on-branch", "primary", "no-identity"]) },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-on-branch":
        return "Only a worktree on a branch of its own can be sent.";
      case "primary":
        return "The primary checkout can be mirrored but not sent: it is the project itself.";
      case "no-identity":
        return "This repository has no shared identity, so no other device can be matched to it.";
    }
  }
}

const decodeReceiveWorktreeResult = Schema.decodeUnknownSync(
  SyncReceiveWorktreeResultSchema,
);

// Keyed by the source worktree id, the only id the caller holds until the
// create lands. Frames are droppable presence, the result is the truth.
export function progressTo(
  ctx: HandlerContext,
  sourceWorktreeId: string,
): (frame: ProgressFrame) => void {
  const notify = ctx.notifier(syncContract, "pullProgress");
  return (frame) => notify({ sourceWorktreeId, ...frame });
}

// A cancel during the files step removes the landed worktree: the move is
// one thing to the user, and half its files is not it.
export const pullWorktree = (
  {
    sourceDeviceId,
    sourceProjectId,
    sourceWorktreeId,
    sourceIdentity,
    branch,
    worktreeName,
    runSetup,
    ignoreMode,
    ignores,
    cloneInto,
  }: typeof SyncPullWorktreePayloadSchema.Type,
  ctx: HandlerContext,
) => {
  const progress = progressTo(ctx, sourceWorktreeId);
  const pull = Effect.gen(function* () {
    const move = yield* Effect.scope;
    const { receipt, keep, ...landed } = yield* peerSource(sourceDeviceId, {
      projectId: sourceProjectId,
      worktreeId: sourceWorktreeId,
    }).pipe(
      Effect.flatMap((source) =>
        landWorktree(
          source,
          {
            identity: sourceIdentity,
            branch,
            landBranch: branch,
            worktreeName,
            runSetup,
            ignoreMode,
            ignores,
            cloneInto,
            sourceWorktreeId,
          },
          ctx,
          progress,
          move,
        ),
      ),
      Effect.scoped,
    );
    yield* keep;

    // Never fatal: the worktree is real, and the outcome rides the result.
    let files: FilesBrought | undefined;
    if (pullBringsIgnoredFiles(ignoreMode)) {
      progress({ step: "files" });
      // The source device can have gone meanwhile (a lid closed during a long
      // setup). The landing stands, and the files say so.
      const source = yield* peerWorktree(
        sourceDeviceId,
        sourceProjectId,
        sourceWorktreeId,
      ).pipe(
        Effect.map((found) =>
          found === undefined
            ? "the source worktree is no longer listed there"
            : found,
        ),
        Effect.catch((error) =>
          Effect.succeed(
            `the other device couldn't be asked: ${messageOf(error)}`,
          ),
        ),
      );
      files =
        typeof source === "string"
          ? { crossed: false, conflicts: 0, error: source }
          : yield* carryIgnoredOnce(
              {
                localRoot: landed.worktree.path,
                localWorktreeId: landed.worktree.id,
                sourceDeviceId,
                sourceProjectId,
                sourceWorktreeId,
                remoteRoot: source.path,
                name: branch,
                ignoreMode,
                ignores: ignores ?? [],
                ignoredPaths: peerSyncFor(sourceDeviceId).allIgnoredPaths({
                  projectId: sourceProjectId,
                  worktreeId: sourceWorktreeId,
                }),
                ignoredRepos: peerSyncFor(sourceDeviceId).ignoredRepos({
                  projectId: sourceProjectId,
                  worktreeId: sourceWorktreeId,
                }),
                direction: "pull",
              },
              (bytes, totalBytes) =>
                progress({ step: "files", bytes, totalBytes }),
            ).pipe(Effect.withSpan("Sync.files"));
    }
    yield* followDescription(
      sourceDeviceId,
      {
        projectId: landed.worktree.projectId,
        worktreeId: landed.worktree.id,
      },
      { projectId: sourceProjectId, worktreeId: sourceWorktreeId },
    ).pipe(describeFailureLogged, Effect.withSpan("Sync.description"));
    yield* (yield* Moves.Moves).remember(
      {
        direction: "pull",
        deviceId: sourceDeviceId,
        projectId: sourceProjectId,
        worktreeId: sourceWorktreeId,
      },
      receipt,
    );
    return { ...landed, ...(files === undefined ? {} : { files }) };
  }).pipe(
    Effect.scoped,
    Effect.withSpan("Sync.pull", {
      attributes: moveAttributes("pull", sourceDeviceId),
    }),
  );
  return Effect.flatMap(Moves.Moves, (moves) =>
    moves.run(ctx, sourceWorktreeId, counted(pull, {}, "bring")),
  );
};

// Holds no data-folder lock: a data-folder move refuses while a move runs.
export const counted = <A, E, R>(
  move: Effect.Effect<A, E, R>,
  ids: { readonly projectId?: string; readonly worktreeId?: string },
  kind: "bring" | "send",
) =>
  Effect.flatMap(EngineChanges, (changes) => changes.counted(move, ids, kind));

const describeFailureLogged = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.asVoid,
    Effect.catch((error) =>
      Effect.sync(() =>
        log.warn("[sync] carrying the title and description failed", error),
      ),
    ),
  );

// A landing refusal is worded on the peer, where "this device" means the
// peer. Contract errors pass as they are, since surfaces branch on their class.
class PeerRefusedError extends Schema.TaggedError<PeerRefusedError>()(
  "PeerRefusedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return `The other device answered: ${this.reason}`;
  }
}

const fromPeer = <A, E, R>(answer: Effect.Effect<A, E, R>) =>
  answer.pipe(
    Effect.mapError((error) =>
      isContractError(error)
        ? error
        : new PeerRefusedError({ reason: messageOf(error) }),
    ),
  );

// A cancel tears the link down, which the peer's landing runs under, so the
// create there dies with its setup script and the copy goes.
export const sendWorktree = (
  input: typeof SyncSendWorktreePayloadSchema.Type,
  ctx: HandlerContext,
  // Only the mirror start's send may take a primary checkout (it lands as
  // mirror/<branch>). A plain send moves a worktree, and the primary is the
  // project itself.
  {
    mirror,
    onCopy,
  }: { mirror?: SyncCheckout; onCopy?: (worktreeId: string) => void } = {},
) => {
  const send = sendWorktreeEffect(input, ctx, mirror, onCopy).pipe(
    Effect.scoped,
    (sending) =>
      counted(
        sending,
        { projectId: input.projectId, worktreeId: input.worktreeId },
        "send",
      ),
    Effect.withSpan("Sync.send", {
      attributes: {
        ...moveAttributes("send", input.targetDeviceId),
        mirror: mirror !== undefined,
      },
    }),
  );
  return mirror !== undefined
    ? send
    : Effect.flatMap(Moves.Moves, (moves) =>
        moves.run(ctx, input.worktreeId, send),
      );
};

// The peer's ordinary delete, so a peer set to keep branches keeps this one
// too: the wire has no verb for the local rollback's branch removal.
export const rollBackSent = (
  targetDeviceId: string,
  copy: { projectId: string; id: string },
) =>
  peerWorktreesFor(targetDeviceId)
    .delete({
      projectId: copy.projectId,
      worktreeId: copy.id,
      force: true,
      oneSide: true,
    })
    .pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.sync(() =>
          log.warn(
            "[sync] could not remove the peer's copy of a cancelled move:",
            error,
          ),
        ),
      ),
    );

const sendWorktreeEffect = (
  {
    targetDeviceId,
    projectId,
    worktreeId,
    runSetup,
    ignoreMode,
    ignores,
    cloneInto,
  }: typeof SyncSendWorktreePayloadSchema.Type,
  ctx: HandlerContext,
  mirror: SyncCheckout | undefined,
  onCopy: ((worktreeId: string) => void) | undefined,
) =>
  Effect.gen(function* () {
    const progress = progressTo(ctx, worktreeId);

    const { project, worktree } = yield* findProjectAndWorktree(
      projectId,
      worktreeId,
    );
    if (worktree.detached || !isRealBranch(worktree.branch)) {
      return yield* new MoveRefusedError({ reason: "not-on-branch" });
    }
    if (worktree.isPrimary && mirror === undefined) {
      return yield* new MoveRefusedError({ reason: "primary" });
    }
    const { identity } = yield* (yield* Identity.Identity).of(project.path);
    if (identity === null) {
      return yield* new MoveRefusedError({ reason: "no-identity" });
    }
    const branch = worktree.branch;
    const landBranch = pullLandingBranch(worktree);

    const peer = peerSyncFor(targetDeviceId);
    // Registered the moment the answer is in, with no interrupt between, so a
    // cancel from then on removes the copy.
    const { receipt, ...landed } = yield* Effect.uninterruptibleMask(
      (restore) =>
        restore(
          offer(
            targetDeviceId,
            project,
            worktreeId,
            (channelId) =>
              fromPeer(
                peer.receiveWorktree({
                  identity,
                  branch,
                  worktreeName: pullWorktreeName(worktree),
                  ...(landBranch === branch ? {} : { landBranch }),
                  sourceWorktreeId: worktreeId,
                  runSetup,
                  ignoreMode,
                  ignores,
                  cloneInto,
                  checkout: mirror,
                  channelId,
                }),
              ),
            (frame) => {
              if (frame.worktreeId !== undefined) onCopy?.(frame.worktreeId);
              progress(frame);
            },
            (answer) =>
              rollBackSent(
                targetDeviceId,
                decodeReceiveWorktreeResult(answer).worktree,
              ),
          ).pipe(Effect.withSpan("Sync.offer")),
        ).pipe(
          Effect.map(decodeReceiveWorktreeResult),
          Effect.tap((answer) =>
            Effect.addFinalizer((exit) =>
              Exit.hasInterrupts(exit)
                ? rollBackSent(targetDeviceId, answer.worktree)
                : Effect.void,
            ),
          ),
        ),
    );

    let files: FilesBrought | undefined;
    if (pullBringsIgnoredFiles(ignoreMode)) {
      progress({ step: "files" });
      files = yield* carryIgnoredOnce(
        {
          localRoot: worktree.path,
          localWorktreeId: worktree.id,
          sourceDeviceId: targetDeviceId,
          sourceProjectId: landed.worktree.projectId,
          sourceWorktreeId: landed.worktree.id,
          remoteRoot: landed.worktree.path,
          name: branch,
          ignoreMode,
          ignores: ignores ?? [],
          ignoredPaths: Effect.flatMap(Git.Git, (git) =>
            git.listIgnoredPaths(worktree.path),
          ),
          ignoredRepos: Effect.flatMap(Git.Git, (git) =>
            git.listIgnoredRepos(worktree.path),
          ),
          direction: "push",
        },
        (bytes, totalBytes) => progress({ step: "files", bytes, totalBytes }),
      ).pipe(Effect.withSpan("Sync.files"));
    }
    yield* followDescription(
      targetDeviceId,
      { projectId, worktreeId },
      {
        projectId: landed.worktree.projectId,
        worktreeId: landed.worktree.id,
      },
    ).pipe(describeFailureLogged, Effect.withSpan("Sync.description"));
    yield* (yield* Moves.Moves).remember(
      { direction: "send", deviceId: targetDeviceId, projectId, worktreeId },
      receipt,
    );
    return {
      source: worktree,
      result: { ...landed, ...(files === undefined ? {} : { files }) },
    };
  });
