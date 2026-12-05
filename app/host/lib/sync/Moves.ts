import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type {
  SyncMoveRef,
  SyncReceipt,
} from "@shigomori/contracts/modules/sync";

class MoveBusyError extends Schema.TaggedError<MoveBusyError>()(
  "MoveBusyError",
  {},
) {
  override get message(): string {
    return "That worktree is already being moved. Wait for it.";
  }
}

export class Moves extends Context.Service<
  Moves,
  {
    // One move of a source worktree at a time. It is held until the move has
    // unwound, so a retry of a cancelled one is refused until then.
    readonly alone: <A, E, R>(
      sourceWorktreeId: string,
      move: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | MoveBusyError, R>;
    readonly fork: <A, E, R>(
      work: Effect.Effect<A, E, R>,
    ) => Effect.Effect<Fiber.Fiber<A, E>, never, R>;
    readonly serve: <A, E, R>(
      peerDeviceId: string,
      work: Effect.Effect<A, E, R>,
    ) => Effect.Effect<Fiber.Fiber<A, E>, never, R>;
    readonly underWay: Effect.Effect<MovesUnderWay>;
    readonly remember: (
      move: SyncMoveRef,
      receipt: SyncReceipt,
    ) => Effect.Effect<void>;
    readonly receiptOf: (
      move: SyncMoveRef,
    ) => Effect.Effect<SyncReceipt | undefined>;
    readonly forget: (move: SyncMoveRef) => Effect.Effect<void>;
  }
>()("sm/host/Moves") {}

export type MovesUnderWay = {
  readonly moving: boolean;
  readonly bringing: ReadonlyArray<string>;
};

// Read by the teardown, so the data-loss rule runs on the hosts' own facts.
// Ephemeral by design (a restart forgets, and the teardown then refuses).
const RECEIPT_LIMIT = 64;
const receiptKey = (move: SyncMoveRef) =>
  `${move.direction}:${move.deviceId}/${move.projectId}/${move.worktreeId}`;

const make = Effect.gen(function* () {
  const forked = yield* FiberSet.make();
  const moving = new Set<string>();
  const receipts = yield* Ref.make(new Map<string, SyncReceipt>());
  const serving = yield* Ref.make(new Map<string, number>());
  const count = (peerDeviceId: string, by: number) =>
    Ref.update(serving, (counts) => {
      const next = new Map(counts);
      const now = (next.get(peerDeviceId) ?? 0) + by;
      if (now > 0) next.set(peerDeviceId, now);
      else next.delete(peerDeviceId);
      return next;
    });

  const alone = <A, E, R>(
    sourceWorktreeId: string,
    move: Effect.Effect<A, E, R>,
  ) =>
    Effect.acquireUseRelease(
      Effect.suspend(() => {
        if (moving.has(sourceWorktreeId))
          return Effect.fail(new MoveBusyError());
        moving.add(sourceWorktreeId);
        return Effect.void;
      }),
      () => move,
      () => Effect.sync(() => moving.delete(sourceWorktreeId)),
    );

  const remember = Effect.fn("Moves.remember")(function* (
    move: SyncMoveRef,
    receipt: SyncReceipt,
  ) {
    const key = receiptKey(move);
    yield* Ref.update(receipts, (kept) => {
      const next = new Map(kept);
      next.delete(key);
      next.set(key, receipt);
      for (const oldest of next.keys()) {
        if (next.size <= RECEIPT_LIMIT) break;
        next.delete(oldest);
      }
      return next;
    });
  });

  const receiptOf = Effect.fn("Moves.receiptOf")(function* (move: SyncMoveRef) {
    return (yield* Ref.get(receipts)).get(receiptKey(move));
  });

  const forget = Effect.fn("Moves.forget")(function* (move: SyncMoveRef) {
    yield* Ref.update(receipts, (kept) => {
      const next = new Map(kept);
      next.delete(receiptKey(move));
      return next;
    });
  });

  return Moves.of({
    // oxlint-disable-next-line shigomori/effect-fn-service-methods -- generic over the move it runs, which Effect.fn's signature would erase
    alone,
    // oxlint-disable-next-line shigomori/effect-fn-service-methods -- generic over the work it forks, which Effect.fn's signature would erase
    fork: (work) => FiberSet.run(forked, work),
    // Counted inside its fiber, so a serve that never starts is never counted.
    // oxlint-disable-next-line shigomori/effect-fn-service-methods -- generic over the work it serves, which Effect.fn's signature would erase
    serve: (peerDeviceId, work) =>
      FiberSet.run(
        forked,
        Effect.acquireUseRelease(
          count(peerDeviceId, 1),
          () => work,
          () => count(peerDeviceId, -1),
        ),
      ),
    underWay: Effect.map(
      Effect.all([FiberSet.size(forked), Ref.get(serving)]),
      ([rest, counts]) => {
        const served = [...counts.values()].reduce((sum, n) => sum + n, 0);
        return {
          moving: moving.size > 0 || rest > served,
          bringing: [...counts.keys()],
        };
      },
    ),
    remember,
    receiptOf,
    forget,
  });
});

export const layer = Layer.effect(Moves, make);
