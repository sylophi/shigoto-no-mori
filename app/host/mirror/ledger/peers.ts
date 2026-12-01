import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { MovedSource } from "@shigomori/contracts/schemas";
import { WorktreeRemovalSchema } from "@shigomori/contracts/schemas/worktree";
import { ageOf, stamp, type Stamp } from "@shigomori/engine/keptAnswers";
import {
  MIRROR_LABEL_LOCAL_PROJECT,
  mirrorSessions,
  runningEngine,
} from "../registry";
import type { Copy, Ends } from "./ends";
import type { Marks } from "./marks";

const COPY_GONE_DETAIL =
  "The copy on the other device was deleted or moved, so the mirror ended. This worktree stays unless the copy was deleted with the two in step.";

const GONE_COPY_MS = 2 * 60_000;

const decodeRemoval = Schema.decodeUnknownOption(WorktreeRemovalSchema);

type Original = {
  readonly projectId: string;
  readonly worktreeId: string;
};

export type Taken = Original & { readonly expect: MovedSource };

export const makePeers = ({
  marks,
  ends,
}: {
  readonly marks: Marks;
  readonly ends: Ends;
}) =>
  Effect.sync(() => {
    // Remembers recently ended mirrors so a peer's removal announcement
    // arriving after gitFollow still finds the original.
    const goneCopies = new Map<
      string,
      { readonly at: Stamp; readonly originals: readonly Original[] }
    >();

    // Terminates both mirrors and one-shot transfers with departed peers,
    // keeping copies since the peer is gone.
    const endMirrorsWithPeers = Effect.fn("MirrorLedger.endMirrorsWithPeers")(
      function* (
        stillOnAccount: (deviceId: string) => boolean,
        detail: string,
      ) {
        const daemon = yield* runningEngine;
        if (daemon === null) return;
        yield* ends.endSessions(
          daemon,
          (yield* daemon.sessions).filter(
            (raw) => !stillOnAccount(raw.deviceId),
          ),
          "a mirror with a device that left the account",
          detail,
        );
      },
    );

    const endMirrorsIntoGoneCopy = Effect.fnUntraced(function* (
      deviceId: string,
      projectId: string,
      worktreeId: string,
    ) {
      const daemon = yield* runningEngine;
      if (daemon === null) return;
      const doomed = (yield* mirrorSessions(daemon)).filter(
        (raw) =>
          raw.deviceId === deviceId &&
          raw.projectId === projectId &&
          raw.worktreeId === worktreeId &&
          !marks.endingSessions.has(raw.session),
      );
      if (doomed.length > 0) {
        const now = yield* stamp;
        for (const [key, gone] of goneCopies) {
          if (ageOf(gone.at, now) > GONE_COPY_MS) goneCopies.delete(key);
        }
        goneCopies.set(`${deviceId}:${projectId}:${worktreeId}`, {
          at: now,
          // Capture worktreeIdNow before terminating sessions.
          originals: doomed.map((raw): Original => ({
            projectId: raw.labels[MIRROR_LABEL_LOCAL_PROJECT] ?? "",
            worktreeId: marks.worktreeIdNow(raw),
          })),
        });
      }
      yield* ends.endSessions(
        daemon,
        doomed,
        "a mirror whose copy is gone",
        COPY_GONE_DETAIL,
      );
    });

    const endMirrorsOnPeerRemoval = Effect.fn(
      "MirrorLedger.endMirrorsOnPeerRemoval",
    )(function* (deviceId: string, payload: unknown) {
      const removal = decodeRemoval(payload);
      if (Option.isNone(removal) || removal.value.state !== "removed") {
        return [];
      }
      const { projectId, worktreeId, expect } = removal.value;
      yield* endMirrorsIntoGoneCopy(deviceId, projectId, worktreeId);
      if (expect === undefined) return [];
      const key = `${deviceId}:${projectId}:${worktreeId}`;
      const gone = goneCopies.get(key);
      goneCopies.delete(key);
      if (gone === undefined || ageOf(gone.at, yield* stamp) > GONE_COPY_MS) {
        return [];
      }
      return gone.originals.map((original): Taken => ({
        projectId: original.projectId,
        worktreeId: original.worktreeId,
        expect,
      }));
    });

    const endMirrorIfCopyGone = Effect.fn("MirrorLedger.endMirrorIfCopyGone")(
      function* (copy: Copy) {
        if (!(yield* ends.copyIsGone(copy))) return false;
        yield* endMirrorsIntoGoneCopy(
          copy.deviceId,
          copy.projectId,
          copy.worktreeId,
        );
        return true;
      },
    );

    return {
      endMirrorsWithPeers,
      endMirrorsOnPeerRemoval,
      endMirrorIfCopyGone,
    };
  });
