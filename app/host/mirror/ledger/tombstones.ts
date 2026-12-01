import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import {
  isHaltedStatus,
  type MirrorSession,
  mirrorFilesSettled,
  mirrorProblemCount,
} from "@shigomori/contracts/modules/mirror";
import type { MovedSource } from "@shigomori/contracts/schemas";
import { answerWithin } from "@shigomori/engine/liveness";
import type { Stopped } from "@shigomori/engine/MirrorsOnDelete";
import { PeerReach, peerMirrorFor } from "@host/ipc/PeerReach";
import { messageOf } from "@shigomori/engine/errorDocument";
import { log } from "@shared/log";
import { PROBE_TIMEOUT_MS } from "@shared/remote/link";
import type { MirrorEngine } from "../MirrorEngine";
import { peerHolding } from "../peerHolding";
import {
  engineOrNull,
  findSession,
  type MirrorSessionRaw,
  mirrorSessions,
  onMirrorBranch,
  runningEngine,
} from "../registry";
import type { Ends } from "./ends";
import type { Marks } from "./marks";
import type { Streams } from "./streams";

const KEPT_DETAIL =
  "This worktree wasn't deleted, so its mirror ended. The copy on the other device stays as a worktree.";

const inStep = (session: Parameters<typeof mirrorFilesSettled>[0]): boolean =>
  mirrorFilesSettled(session) &&
  mirrorProblemCount(session.local, session.remote) === 0;

const stuck = (session: MirrorSessionRaw): boolean =>
  session.paused ||
  isHaltedStatus(session.status) ||
  !session.local.connected ||
  !session.remote.connected ||
  session.conflicts.length + session.excludedConflicts > 0;

export const makeTombstones = ({
  marks,
  ends,
  streams,
}: {
  readonly marks: Marks;
  readonly ends: Ends;
  readonly streams: Streams;
}) =>
  Effect.gen(function* () {
    const reach = yield* PeerReach;

    // Tracks CLI-initiated deletes whose cleanup spans two IPC calls.
    const fromTerminal = new Map<string, Stopped>();

    // Called after delete or relocate completes. Relocates pass the pre-move
    // path-derived id.
    const stopMirrorsForWorktree = Effect.fn(
      "MirrorLedger.stopMirrorsForWorktree",
    )(function* (localWorktreeId: string) {
      const daemon = yield* engineOrNull;
      if (daemon === null) return;
      if ((yield* daemon.status) === "running") {
        yield* ends.endSessionsOnWorktree(daemon, localWorktreeId);
      } else {
        marks.pendingStops.add(localWorktreeId);
      }
      daemon.forgetHistory(localWorktreeId);
    });

    const withSessionsOn = <E, R>(
      localWorktreeIds: readonly string[],
      use: (
        daemon: MirrorEngine["Service"],
        sessions: readonly MirrorSessionRaw[],
      ) => Effect.Effect<unknown, E, R>,
    ) =>
      Effect.gen(function* () {
        const daemon = yield* runningEngine;
        if (daemon === null) return;
        yield* use(
          daemon,
          (yield* mirrorSessions(daemon)).filter((raw) =>
            localWorktreeIds.includes(marks.worktreeIdNow(raw)),
          ),
        );
      });

    // Verify branch tip and file settlement before deleting copies so unsynced
    // work is kept.
    const lookAtCopiesOf = Effect.fn("MirrorLedger.lookAtCopiesOf")(
      function* (localWorktreeId: string, branch: string, tip: string) {
        const looks = new Map<string, MovedSource>();
        yield* withSessionsOn([localWorktreeId], (daemon, sessions) =>
          Effect.forEach(
            sessions.filter((raw) => !stuck(raw)),
            (raw) =>
              Effect.gen(function* () {
                const expect = yield* peerHolding(
                  raw.deviceId,
                  { projectId: raw.projectId, worktreeId: raw.worktreeId },
                  branch,
                );
                if (expect?.branchTip !== tip) return;
                const live = (yield* findSession(daemon, raw.session)) ?? raw;
                if (inStep(live)) looks.set(raw.session, expect);
              }),
            { concurrency: "unbounded", discard: true },
          ),
        );
        return looks;
      },
      Effect.provideService(PeerReach, reach),
    );

    // Confirm settlement before and after reading peerHolding, before delete
    // kills the stream. A primary's copy (on mirror/<branch>) takes nothing: a
    // primary is never deleted.
    const lookAtOriginalOf = Effect.fn("MirrorLedger.lookAtOriginalOf")(
      function* (worktreeId: string, branch: string, tip: string) {
        const stream = streams.mirrorStreamInto(worktreeId);
        if (stream === undefined) return undefined;
        const settled = Effect.map(
          answerWithin(
            peerMirrorFor(stream.peerDeviceId).list(),
            PROBE_TIMEOUT_MS,
          ),
          (listed) =>
            Option.isSome(listed) && Exit.isSuccess(listed.value)
              ? listed.value.value.sessions.find(
                  (running: MirrorSession) =>
                    running.localWorktreeId === stream.peerWorktreeId &&
                    inStep(running),
                )
              : undefined,
        );
        const session = yield* settled;
        if (session === undefined || onMirrorBranch(session)) return undefined;
        const expect = yield* peerHolding(
          stream.peerDeviceId,
          {
            projectId: session.localProjectId,
            worktreeId: session.localWorktreeId,
          },
          branch,
        );
        if (expect?.branchTip !== tip) return undefined;
        return (yield* settled)?.session === session.session
          ? expect
          : undefined;
      },
      Effect.provideService(PeerReach, reach),
    );

    // Pause before deleting files so Mutagen does not sync deletions to the
    // peer.
    const pauseMirrorsOn = Effect.fn("MirrorLedger.pauseMirrorsOn")(function* (
      localWorktreeIds: readonly string[],
    ) {
      const paused: string[] = [];
      yield* withSessionsOn(localWorktreeIds, (daemon, sessions) =>
        Effect.forEach(
          sessions.filter((raw) => !raw.paused),
          (raw) =>
            Effect.map(daemon.pause(raw.session), () => {
              paused.push(raw.session);
            }),
          { concurrency: "unbounded", discard: true },
        ),
      );
      return paused;
    });

    const resumeMirrors = Effect.fn("MirrorLedger.resumeMirrors")(function* (
      sessions: readonly string[],
    ) {
      const daemon = yield* runningEngine;
      if (daemon === null) return;
      yield* Effect.forEach(
        sessions,
        (session) =>
          daemon
            .resume(session)
            .pipe(
              Effect.catch((error) =>
                Effect.sync(() =>
                  log.warn(
                    `[mirror] could not resume a mirror: ${messageOf(error)}`,
                  ),
                ),
              ),
            ),
        { concurrency: "unbounded", discard: true },
      );
    });

    const endMirrorsOfKept = Effect.fn("MirrorLedger.endMirrorsOfKept")(
      (localWorktreeIds: readonly string[]) =>
        withSessionsOn(localWorktreeIds, (daemon, sessions) =>
          ends.endSessions(
            daemon,
            sessions,
            "the mirror of a worktree kept",
            KEPT_DETAIL,
          ),
        ),
    );

    const deleteCopiesOf = Effect.fn("MirrorLedger.deleteCopiesOf")(function* (
      localWorktreeId: string,
      looks: ReadonlyMap<string, MovedSource>,
    ) {
      const daemon = yield* engineOrNull;
      if (daemon === null) return;
      if ((yield* daemon.status) === "running") {
        yield* Effect.forEach(
          (yield* mirrorSessions(daemon)).filter(
            (raw) => marks.worktreeIdNow(raw) === localWorktreeId,
          ),
          (raw) => {
            const expect = looks.get(raw.session);
            if (expect === undefined) {
              return ends.endOnce(raw.session, daemon.terminate(raw.session));
            }
            return ends.endThenDeleteCopy(daemon, raw, { expect }).pipe(
              Effect.flatMap((stayed) =>
                stayed === undefined
                  ? Effect.void
                  : Effect.sync(() =>
                      log.warn(
                        `[mirror] the copy of a deleted worktree stayed: ${stayed}`,
                      ),
                    ),
              ),
              Effect.ignoreCause({
                log: "Warn",
                message: "[mirror] the mirror of a deleted worktree didn't end",
              }),
            );
          },
          { concurrency: "unbounded", discard: true },
        );
      } else {
        marks.pendingStops.add(localWorktreeId);
      }
      daemon.forgetHistory(localWorktreeId);
    });

    const keepTerminalStop = (worktreeId: string, stopped: Stopped): void => {
      fromTerminal.set(worktreeId, stopped);
    };

    const takeTerminalStop = (worktreeId: string): Stopped | undefined => {
      const stopped = fromTerminal.get(worktreeId);
      fromTerminal.delete(worktreeId);
      return stopped;
    };

    return {
      stopMirrorsForWorktree,
      lookAtCopiesOf,
      lookAtOriginalOf,
      pauseMirrorsOn,
      resumeMirrors,
      endMirrorsOfKept,
      deleteCopiesOf,
      holdRootChecks: marks.holdingRoots.hold,
      keepTerminalStop,
      takeTerminalStop,
    };
  });
