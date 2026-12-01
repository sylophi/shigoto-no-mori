import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type { MovedSource } from "@shigomori/contracts/schemas";
import * as Git from "@shigomori/engine/Git";
import {
  type DeleteEnd,
  MirrorsOnDelete,
} from "@shigomori/engine/MirrorsOnDelete";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HostPushes from "@host/lib/HostPushes";
import { MirrorLedger } from "./MirrorLedger";

const NO_LOOK = {
  copies: new Map<string, MovedSource>(),
  original: undefined,
};

export const mirrorsOnDelete = (sides: "both" | "this") =>
  Effect.gen(function* () {
    const ledger = yield* MirrorLedger;
    const pushes = yield* HostPushes.HostPushes;
    const worktrees = yield* EngineWorktrees.Worktrees;
    const git = yield* Git.Git;

    const look = (projectId: string, worktreeId: string) =>
      Effect.gen(function* () {
        const { project, worktree } = yield* worktrees.resolveById(
          yield* worktrees.nowhere,
          { projectId, worktreeId },
        );
        if (worktree.detached) return NO_LOOK;
        const { branch } = worktree;
        const tip = yield* git.refTip(project.path, `refs/heads/${branch}`);
        if (Option.isNone(tip)) return NO_LOOK;
        return {
          copies: yield* ledger.lookAtCopiesOf(worktreeId, branch, tip.value),
          original: yield* ledger.lookAtOriginalOf(
            worktreeId,
            branch,
            tip.value,
          ),
        };
      }).pipe(
        Effect.orElseSucceed(() => NO_LOOK),
        Effect.interruptible,
      );

    return MirrorsOnDelete.of({
      stop: ({ projectId, worktreeId }) =>
        Effect.gen(function* () {
          const { copies, original } =
            sides === "both" ? yield* look(projectId, worktreeId) : NO_LOOK;
          // Suppress missing-root sweeps while this delete handles the mirrors.
          const releaseRoots = ledger.holdRootChecks([worktreeId]);
          const paused = yield* ledger
            .pauseMirrorsOn([worktreeId])
            .pipe(Effect.onError(() => Effect.sync(releaseRoots)));
          const releaseServing = ledger.holdServing([worktreeId]);
          return (end: DeleteEnd) =>
            Effect.gen(function* () {
              releaseServing();
              if (end === "short") yield* ledger.resumeMirrors(paused);
              if (end === "kept") yield* ledger.endMirrorsOfKept([worktreeId]);
              if (end !== "gone" || sides === "this") {
                releaseRoots();
                return;
              }
              yield* pushes.publish(worktreesContract, "removal", {
                projectId,
                worktreeId,
                state: "removed",
                ...(original === undefined ? {} : { expect: original }),
              });
              // Fork remote copy deletion so local delete does not wait on the
              // peer.
              yield* Effect.forkDetach(
                ledger
                  .deleteCopiesOf(worktreeId, copies)
                  .pipe(Effect.ensuring(Effect.sync(releaseRoots))),
              );
            });
        }),
    });
  });

const terminalDeleteEnded = (worktreeId: string, end: DeleteEnd) =>
  Effect.flatMap(MirrorLedger, (ledger) => {
    const stopped = ledger.takeTerminalStop(worktreeId);
    return stopped === undefined ? Effect.void : stopped(end);
  });

export const stopMirrorForDelete = (worktree: {
  readonly projectId: string;
  readonly worktreeId: string;
}) =>
  Effect.gen(function* () {
    // Clean up any prior CLI delete that died before reporting completion.
    yield* terminalDeleteEnded(worktree.worktreeId, "kept");
    const mirrors = yield* mirrorsOnDelete("both");
    (yield* MirrorLedger).keepTerminalStop(
      worktree.worktreeId,
      yield* mirrors.stop(worktree),
    );
  });

export const mirrorDeleteDone = ({
  worktreeId,
  gone,
}: {
  readonly worktreeId: string;
  readonly gone: boolean;
}) => terminalDeleteEnded(worktreeId, gone ? "gone" : "kept");

export const mirrorDeleteStoppedShort = ({
  worktreeId,
}: {
  readonly worktreeId: string;
}) => terminalDeleteEnded(worktreeId, "short");
