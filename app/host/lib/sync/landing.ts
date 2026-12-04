import { callFailureOf } from "@shigomori/contracts/errors";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import {
  type MirrorIgnoreMode,
  pullBringsIgnoredFiles,
  type SyncCheckout,
  type SyncCloneInto,
  type SyncPullProgress,
  type SyncReceipt,
  syncContract,
} from "@shigomori/contracts/modules/sync";
import type { HandlerContext } from "@shared/ipc/transport";
import {
  branchInTheWay,
  pullBranchCollision,
  pullBranchInTheWay,
  pullFolderCollision,
} from "@shared/pullCollision";
import { type Project } from "@shigomori/contracts/schemas";
import { asCall, changing } from "@host/lib/Engine";
import * as Worktrees from "@host/lib/Worktrees";
import { incomingRef as incomingRefFor } from "@shigomori/engine/Bundle";
import * as Dirty from "@shigomori/engine/Dirty";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import * as Git from "@shigomori/engine/Git";
import {
  findProject,
  findProjectByIdentity,
  findProjectByIdentityOrFail,
} from "@host/lib/projects";
import { cloneCheckoutFromPeer } from "@host/lib/sync/cloneFromPeer";
import { MoveCancelledError } from "@host/lib/sync/Moves";
import {
  attachLinkFarEnd,
  linkSource,
  type ProgressFrame,
  type WorktreeSource,
} from "@host/lib/sync/sourceLink";
import { worktreeNotifiers } from "@host/ipc/worktreeNotifiers";
import {
  copyCheckoutConfig,
  refuseUnmakeableSymlinks,
} from "@host/mirror/checkout";
import { markMirrorMade } from "@host/mirror/gitState";
import type { EffectHandlers } from "@shigomori/contracts/types";
import type { HostServices } from "@host/process/services";

class SourceBranchGoneError extends Schema.TaggedError<SourceBranchGoneError>()(
  "SourceBranchGoneError",
  { branch: Schema.String },
) {
  override get message(): string {
    return `${this.branch} no longer exists on the source device.`;
  }
}

class LandingCollisionError extends Schema.TaggedError<LandingCollisionError>()(
  "LandingCollisionError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

const refuseLandingCollision = Effect.fnUntraced(function* (
  project: Project,
  branch: string,
  worktreeName: string | undefined,
) {
  const [{ local }, existing] = yield* Effect.all(
    [
      Effect.flatMap(Git.Git, (git) => git.listBranches(project.path)),
      Effect.flatMap(findProject(project.id), (registered) =>
        Effect.map(
          Effect.flatMap(EngineWorktrees.Worktrees, (worktrees) =>
            worktrees.identityList([registered], { primaryRef: false }),
          ),
          ({ rows }) => rows,
        ),
      ),
    ],
    { concurrency: 2 },
  );
  if (local.includes(branch)) {
    const holder = existing.find((w) => w.branch === branch);
    return yield* new LandingCollisionError({
      reason: pullBranchCollision(branch, holder),
    });
  }
  const inTheWay = branchInTheWay(branch, local);
  if (inTheWay !== undefined) {
    return yield* new LandingCollisionError({
      reason: pullBranchInTheWay(branch, inTheWay),
    });
  }
  if (worktreeName !== undefined) {
    const registered = yield* findProject(project.id);
    const { path, taken } = yield* asCall(
      Effect.flatMap(EngineWorktrees.Worktrees, (worktrees) =>
        worktrees.destination(registered, worktreeName),
      ),
    );
    if (taken) {
      return yield* new LandingCollisionError({
        reason: pullFolderCollision(worktreeName, path),
      });
    }
  }
});

export const moveAttributes = (
  direction: "pull" | "send",
  peer: string | undefined,
) => ({ direction, peer });

// The window that asked for a pull sees the new worktree's create phases in
// its list.
export type LandingNotifiers = ReturnType<typeof worktreeNotifiers>;

export type Landing = {
  identity: string;
  branch: string;
  landBranch: string;
  worktreeName?: string;
  runSetup?: boolean;
  ignoreMode?: MirrorIgnoreMode;
  ignores?: readonly string[];
  cloneInto?: SyncCloneInto;
  sourceWorktreeId: string;
  checkout?: SyncCheckout;
};

export const landWorktree = (
  source: WorktreeSource,
  landing: Landing,
  progress: (frame: ProgressFrame) => void,
  move: Scope.Scope,
  notify?: LandingNotifiers,
) =>
  Effect.gen(function* () {
    const { branch, landBranch, sourceWorktreeId } = landing;

    let cloned: Project | undefined;
    let project: Project;
    const { cloneInto } = landing;
    if (cloneInto === undefined) {
      project = yield* findProjectByIdentityOrFail(landing.identity);
    } else {
      const held = yield* findProjectByIdentity(landing.identity);
      if (held === undefined) progress({ step: "clone" });
      project =
        held ??
        (cloned = yield* cloneCheckoutFromPeer(
          source,
          cloneInto,
          landBranch,
          landing.identity,
          (bytes, totalBytes) => progress({ step: "clone", bytes, totalBytes }),
        ).pipe(Effect.withSpan("Landing.clone")));
    }

    yield* refuseLandingCollision(
      project,
      landBranch,
      landing.worktreeName,
    ).pipe(Effect.withSpan("Landing.refusals"));
    yield* refuseUnmakeableSymlinks(project, landing.checkout).pipe(
      Effect.withSpan("Landing.symlinks"),
    );

    // Check tip first because git bundle create silently drops a ref covered by
    // a have.
    const branchTip = yield* source
      .tip(branch)
      .pipe(Effect.withSpan("Landing.tip"));
    if (branchTip === null) {
      return yield* new SourceBranchGoneError({ branch });
    }
    progress({ step: "capture" });
    const capture = yield* source.capture.pipe(
      Effect.withSpan("Landing.capture"),
    );
    const captureCommit = capture.captured ? capture.commit : undefined;
    const captured = captureCommit !== undefined;
    yield* Effect.annotateCurrentSpan("captured", captured);

    const git = yield* Git.Git;
    const tipIsLocal = yield* git.hasCommit(project.path, branchTip);
    const wantRefs = [
      ...(tipIsLocal ? [] : [`refs/heads/${branch}`]),
      ...(captured ? [Dirty.dirtyRef(sourceWorktreeId)] : []),
    ];
    const incomingRef = incomingRefFor(branch);
    return yield* Effect.gen(function* () {
      if (wantRefs.length > 0) {
        const haves = tipIsLocal
          ? [branchTip]
          : yield* git.localBranchTips(project.path);
        yield* source
          .fetch({
            refs: wantRefs,
            into: project,
            onProgress: (bytes, totalBytes) =>
              progress({ step: "transfer", bytes, totalBytes }),
            haves,
          })
          .pipe(
            Effect.withSpan("Landing.fetch", {
              attributes: { refs: wantRefs.length },
            }),
          );
      } else {
        progress({ step: "transfer" });
      }
      if (tipIsLocal) {
        yield* git.updateRef({
          repo: project.path,
          ref: incomingRef,
          commit: branchTip,
        });
      }

      // Read before create so any failure happens before creating the worktree.
      const captureTree =
        captureCommit !== undefined
          ? yield* git.treeOf(project.path, captureCommit)
          : undefined;
      const checkoutConfig = yield* copyCheckoutConfig(
        project,
        landing.checkout,
      );

      const { worktree, dirtyApplied, keep } = yield* landIncoming(
        project,
        {
          branch: landBranch,
          incomingRef,
          worktreeName: landing.worktreeName,
          runSetup: landing.runSetup,
          ignoredFilesFollow: pullBringsIgnoredFiles(landing.ignoreMode)
            ? (landing.ignores ?? [])
            : undefined,
          checkoutConfig,
          capture:
            captureCommit !== undefined
              ? { sourceWorktreeId, commit: captureCommit }
              : undefined,
        },
        progress,
        move,
        notify,
      );
      if (landing.checkout !== undefined) {
        yield* markMirrorMade(worktree.path, landBranch);
      }
      return {
        keep,
        worktree,
        captured,
        dirtyApplied,
        ...(cloned === undefined ? {} : { cloned }),
        receipt: {
          branch,
          branchTip,
          captured,
          dirtyApplied,
          ...(captureTree === undefined ? {} : { captureTree }),
        } satisfies SyncReceipt,
      };
    }).pipe(
      // Always sweep because a stale incoming/foo ref blocks incoming/foo/bar.
      Effect.ensuring(Effect.ignore(git.deleteRef(project.path, incomingRef))),
      Effect.onError(() =>
        captureCommit === undefined
          ? Effect.void
          : Effect.ignore(
              git.deleteRef(
                project.path,
                Dirty.dirtyRef(sourceWorktreeId),
                captureCommit,
              ),
            ),
      ),
    );
  });

export const landForSender: EffectHandlers<
  typeof syncContract,
  HandlerContext,
  HostServices
>["receiveWorktree"] = ({ channelId, landBranch, ...landing }, ctx) => {
  const link = attachLinkFarEnd(ctx, channelId);
  return Effect.gen(function* () {
    const move = yield* Effect.scope;
    const source = yield* linkSource(link);
    const { receipt, keep, ...landed } = yield* landWorktree(
      source,
      { ...landing, landBranch: landBranch ?? landing.branch },
      // The sender counts the bundle's bytes itself as it sends them.
      (frame) => {
        if (frame.bytes === undefined) link.post({ progress: frame });
      },
      move,
      worktreeNotifiers(ctx),
    );
    yield* keep;
    return { ...landed, receipt };
  }).pipe(
    Effect.scoped,
    Effect.withSpan("Sync.receive", {
      attributes: moveAttributes("send", ctx.callerDeviceId),
    }),
    Effect.raceFirst(
      Effect.andThen(
        Deferred.await(link.closed),
        Effect.fail(new MoveCancelledError()),
      ),
    ),
    Effect.catch((error) =>
      Effect.flatMap(Deferred.isDone(link.closed), (cancelled) =>
        Effect.fail(cancelled ? new MoveCancelledError() : error),
      ),
    ),
  );
};

type IncomingInput = {
  branch: string;
  incomingRef: string;
  worktreeName: string | undefined;
  runSetup: boolean | undefined;
  ignoredFilesFollow: readonly string[] | undefined;
  checkoutConfig: SyncCheckout | undefined;
  capture: { sourceWorktreeId: string; commit: string } | undefined;
};

type IncomingProgress = (
  frame: Pick<SyncPullProgress, "step" | "createPhase" | "worktreeId">,
) => void;

const landIncoming = (
  project: Project,
  input: IncomingInput,
  progress: IncomingProgress,
  move: Scope.Scope,
  notify: LandingNotifiers | undefined,
) =>
  // Hold as one change so a data-dir move cannot re-key the worktree before the
  // capture ref moves.
  changing(
    landWhole(project, input, progress, move, notify),
    { projectId: project.id },
    "land",
  ).pipe(
    Effect.catchTag(
      ["DataDirMoving", "DataDirMoved", "DataDirLockUnavailable"],
      (error) => Effect.fail(callFailureOf(error)),
    ),
  );

const landWhole = (
  project: Project,
  input: IncomingInput,
  progress: IncomingProgress,
  move: Scope.Scope,
  notify: LandingNotifiers | undefined,
) =>
  Effect.gen(function* () {
    // Leave checkout unset so the worktree creates branch instead of detaching
    // on incomingRef.
    progress({ step: "create" });
    const { worktree, keep } = yield* (yield* Worktrees.Worktrees)
      .createHeld(
        {
          projectId: project.id,
          branchName: input.branch,
          base: input.incomingRef,
          worktreeName: input.worktreeName,
          skipSetup: input.runSetup === false,
          ignoredFilesFollow: input.ignoredFilesFollow,
          checkoutConfig: input.checkoutConfig,
        },
        {
          notifyCarryOverComplete: (payload) =>
            notify?.notifyCarryOverComplete(payload),
          notifyCreated: (made) =>
            progress({ step: "create", worktreeId: made.id }),
          notifyPhase: (payload) => {
            notify?.notifyPhase(payload);
            if (payload.phase !== "idle") {
              progress({ step: "create", createPhase: payload.phase });
            }
          },
        },
      )
      .pipe(Effect.withSpan("Landing.create"), Scope.provide(move));

    progress({ step: "apply" });
    let dirtyApplied = false;
    const { capture } = input;
    if (capture !== undefined) {
      const sourceDirtyRef = Dirty.dirtyRef(capture.sourceWorktreeId);
      const localDirtyRef = Dirty.dirtyRef(worktree.id);
      const git = yield* Git.Git;
      yield* git.updateRef({
        repo: project.path,
        ref: localDirtyRef,
        commit: capture.commit,
      });
      // Skip delete if both devices derived the same path-based worktree id.
      if (localDirtyRef !== sourceDirtyRef) {
        yield* git.deleteRef(project.path, sourceDirtyRef);
      }
      // Keep the worktree if apply fails. The capture stays parked under
      // localDirtyRef.
      dirtyApplied = yield* Effect.flatMap(Dirty.Dirty, (dirty) =>
        dirty.apply(
          {
            projectPath: project.path,
            worktreePath: worktree.path,
            worktreeId: worktree.id,
          },
          { force: false },
        ),
      ).pipe(
        Effect.withSpan("Landing.apply"),
        Effect.as(true),
        Effect.catch((error) =>
          Effect.logWarning(
            "[sync] dirty apply failed after create:",
            error,
          ).pipe(Effect.as(false)),
        ),
      );
    }
    return { worktree, dirtyApplied, keep };
  });
