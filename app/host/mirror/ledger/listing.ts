import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type {
  MirrorListResult,
  MirrorSession,
  MirrorStarting,
} from "@shigomori/contracts/modules/mirror";
import * as Views from "@host/lib/Views";
import { MirrorEngine } from "../MirrorEngine";
import { annotateMirrorSession } from "../plan";
import { mirrorSessions } from "../registry";
import type { Streams } from "./streams";

// Coalesces rapid daemon cycle snapshots and follower verdicts into one view
// read.
const PICTURE_WINDOW_MS = 150;

export const makeChanges = Effect.gen(function* () {
  const queue = yield* Queue.sliding<void>(1);
  return {
    changed: (): void => {
      Queue.offerUnsafe(queue, undefined);
    },
    changes: Stream.fromQueue(queue),
  };
});

export type Changes = Effect.Success<typeof makeChanges>;

export const makeListing = ({
  changes,
  streams,
}: {
  readonly changes: Changes;
  readonly streams: Streams;
}) =>
  Effect.sync(() => {
    // Keeps terminated sessions visible while the peer deletes the copy so it
    // does not flicker as standalone.
    const stopping = new Map<string, MirrorSession>();

    // Tracks copies created during start until the daemon lists the opened
    // session.
    const starting = new Map<string, MirrorStarting>();

    const list = () =>
      Effect.gen(function* () {
        const daemon = yield* MirrorEngine;
        const status = yield* daemon.status;
        const sessions = (yield* mirrorSessions(daemon)).map((raw) =>
          annotateMirrorSession(raw, daemon.gitStatus(raw.session)),
        );
        const live = new Set(sessions.map((session) => session.session));
        for (const session of sessions) {
          starting.delete(session.localWorktreeId);
        }
        for (const [id, session] of stopping) {
          if (!live.has(id)) sessions.push(session);
        }
        return {
          daemon: status,
          daemonFailure: yield* daemon.failure,
          sessions,
          serving: streams.listServing(),
          starting: [...starting.values()],
        } satisfies MirrorListResult;
      });

    const watch = Views.view("mirror:watch", list, () => false, {
      also: Effect.succeed(
        changes.changes.pipe(Stream.groupedWithin(Infinity, PICTURE_WINDOW_MS)),
      ),
    });

    const noteStarting = (entry: MirrorStarting): void => {
      if (
        starting.get(entry.localWorktreeId)?.worktreeId === entry.worktreeId
      ) {
        return;
      }
      starting.set(entry.localWorktreeId, entry);
      changes.changed();
    };

    const forgetStarting = (localWorktreeId: string): void => {
      if (starting.delete(localWorktreeId)) changes.changed();
    };

    const whileStopping = <A, E, R>(
      session: string,
      shown: MirrorSession,
      run: Effect.Effect<A, E, R>,
    ) =>
      Effect.sync(() => stopping.set(session, shown)).pipe(
        Effect.andThen(run),
        Effect.ensuring(
          Effect.sync(() => {
            stopping.delete(session);
            changes.changed();
          }),
        ),
      );

    return {
      changed: changes.changed,
      list,
      watch,
      noteStarting,
      forgetStarting,
      whileStopping,
    };
  });
