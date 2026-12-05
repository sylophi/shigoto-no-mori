// Runs on the host's own services with no caller, so a queued move runs
// with every window closed. Held while the app runs: a quit drops them.
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import {
  queuedMoveKey,
  type SyncMoveRef,
  type SyncQueuedMove,
  type SyncQueueMovePayload,
} from "@shigomori/contracts/modules/sync";
import { messageOf } from "@shigomori/engine/errorDocument";
import { PeerReach } from "@host/ipc/PeerReach";
import * as DeviceId from "@host/lib/config/DeviceId";
import * as Scripts from "@host/lib/Scripts";
import * as Views from "@host/lib/Views";
import type { HostServices } from "@host/process/services";
import { transfer } from "./transfer";

type RunServices = Exclude<HostServices, MoveQueue>;

export class MoveQueue extends Context.Service<
  MoveQueue,
  {
    readonly queue: (move: SyncQueueMovePayload) => Effect.Effect<void>;
    readonly drop: (ref: SyncMoveRef) => Effect.Effect<void>;
    readonly watch: Stream.Stream<
      readonly SyncQueuedMove[],
      unknown,
      Views.Services
    >;
    readonly pending: Effect.Effect<number>;
  }
>()("sm/host/MoveQueue") {}

const make = Effect.gen(function* () {
  const reach = yield* PeerReach;
  const here = yield* DeviceId.DeviceId;
  const services = yield* Effect.context<RunServices>();
  const held = yield* SubscriptionRef.make<ReadonlyMap<string, SyncQueuedMove>>(
    new Map(),
  );
  const running = yield* FiberMap.make<string>();
  // An admission, a queue and a drop never interleave, so a drop always has
  // the last word.
  const lock = yield* Semaphore.make(1);

  const settle = (key: string, state: SyncQueuedMove["state"]) =>
    SubscriptionRef.update(held, (moves) => {
      const move = moves.get(key);
      if (move === undefined) return moves;
      return new Map(moves).set(key, { ...move, state });
    });

  // Nobody is watching, so the progress goes nowhere: the outcome is the
  // queue's state.
  const start = Effect.fnUntraced(function* (key: string) {
    const move = (yield* SubscriptionRef.get(held)).get(key);
    if (move?.state.status !== "waiting") return;
    yield* settle(key, { status: "running" });
    yield* FiberMap.run(
      running,
      key,
      transfer(move, () => {}).pipe(
        Effect.provideContext(services),
        Effect.matchCauseEffect({
          onSuccess: ({ worktree, source }) =>
            settle(key, {
              status: "done",
              landed: {
                deviceId: move.direction === "send" ? move.deviceId : here.id,
                projectId: worktree.projectId,
                worktreeId: worktree.id,
              },
              ...(source?.error === undefined
                ? {}
                : { sourceError: source.error }),
            }),
          onFailure: (cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : settle(key, {
                  status: "failed",
                  error: messageOf(Cause.squash(cause)),
                }),
        }),
      ),
    );
  });

  yield* reach.admissions.pipe(
    Stream.runForEach((deviceId) =>
      Effect.flatMap(SubscriptionRef.get(held), (moves) =>
        Effect.forEach(
          [...moves].filter(([, move]) => move.deviceId === deviceId),
          ([key]) => start(key),
          { discard: true },
        ),
      ).pipe(lock.withPermit),
    ),
    Effect.forkScoped,
  );

  const queue = Effect.fn("MoveQueue.queue")(function* (
    move: SyncQueueMovePayload,
  ) {
    const key = queuedMoveKey(move);
    yield* FiberMap.remove(running, key);
    yield* SubscriptionRef.update(held, (moves) =>
      new Map(moves).set(key, { ...move, state: { status: "waiting" } }),
    );
    if (reach.admits(move.deviceId)) yield* start(key);
  }, lock.withPermit);

  const drop = Effect.fn("MoveQueue.drop")(function* (ref: SyncMoveRef) {
    const key = queuedMoveKey(ref);
    yield* SubscriptionRef.update(held, (moves) => {
      const next = new Map(moves);
      next.delete(key);
      return next;
    });
    yield* FiberMap.remove(running, key);
  }, lock.withPermit);

  const list = Effect.map(SubscriptionRef.get(held), (moves) => [
    ...moves.values(),
  ]);

  return MoveQueue.of({
    queue,
    drop,
    watch: Views.view(
      "sync:queued",
      () => list,
      () => false,
      {
        also: Effect.succeed(SubscriptionRef.changes(held)),
      },
    ),
    pending: Effect.map(
      list,
      (moves) =>
        moves.filter(
          (move) =>
            move.state.status === "waiting" || move.state.status === "running",
        ).length,
    ),
  });
});

export const layer = Layer.effect(MoveQueue, make);

export const hostBusy = Effect.all([
  Effect.flatMap(Scripts.Scripts, (scripts) => scripts.busy),
  Effect.flatMap(MoveQueue, (queue) => queue.pending),
]).pipe(
  Effect.map(([busy, queuedMoves]) => Object.assign({}, busy, { queuedMoves })),
);
