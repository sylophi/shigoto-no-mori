import {
  callOf,
  channelOf,
  type ContractModule,
} from "@shigomori/contracts/contract";
import { LinkPeer } from "@shigomori/contracts/link";
import type { PushKeys, PushProducerPayload } from "@shigomori/contracts/types";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import type { Table } from "@shigomori/engine/StoreChanges";
import * as Arr from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as RcMap from "effect/RcMap";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Stream from "effect/Stream";
import * as HostPushes from "./HostPushes";

export type Services =
  | StoreChanges.StoreChanges
  | HostPushes.HostPushes
  | ViewShares;

// Equal by key alone, so a subscriber finds the read already running for it.
class Shared implements Equal.Equal {
  readonly key: string;
  readonly read: Stream.Stream<Sent, unknown>;
  constructor(key: string, read: Stream.Stream<Sent, unknown>) {
    this.key = key;
    this.read = read;
  }
  [Equal.symbol](that: unknown): boolean {
    return that instanceof Shared && that.key === this.key;
  }
  [Hash.symbol](): number {
    return Hash.string(this.key);
  }
}

// Numbered, so how far a link has taken a view's values can be told.
type Sent = { readonly at: number; readonly value: unknown };

const NOTHING = Symbol("nothing shown yet");

// The last answered ask is all of them once the read is gone, so no refresh
// waits on it. `shows`, `sent` and `laid` are written by a read and by a put
// alike, each in one synchronous step, so neither lands across the other.
type Hearer = {
  readonly asks: PubSub.PubSub<void>;
  readonly asked: Ref.Ref<number>;
  readonly landed: SubscriptionRef.SubscriptionRef<number>;
  readonly out: Queue.Queue<Sent, unknown>;
  shows: unknown;
  sent: number;
  laid: number;
};

type Heard = {
  readonly asked: Stream.Stream<void>;
  readonly landing: <E, R>(
    read: Effect.Effect<unknown, E, R>,
  ) => Effect.Effect<void, E, R>;
  readonly sent: Stream.Stream<Sent, unknown>;
  readonly failed: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
};

// One subscriber's stream of a view. `taken` is the last value its reader
// came back for more after.
type Taker = { readonly key: string; readonly link: unknown; taken: number };

const show = (hearer: Hearer, value: unknown): void => {
  if (hearer.shows !== NOTHING && Equal.equals(hearer.shows, value)) return;
  hearer.shows = value;
  hearer.sent += 1;
  Queue.offerUnsafe(hearer.out, { at: hearer.sent, value });
};

// A read that a put crossed is read again: it may have begun before the
// change the put shows.
const showing = <E, R>(
  hearer: Hearer,
  read: Effect.Effect<unknown, E, R>,
): Effect.Effect<void, E, R> =>
  Effect.suspend(() => {
    const laid = hearer.laid;
    return Effect.flatMap(read, (value) =>
      hearer.laid === laid
        ? Effect.sync(() => show(hearer, value))
        : showing(hearer, read),
    );
  });

// A late subscriber starts from the current value. A slow one skips to the
// latest, which is all a view promises.
export class ViewShares extends Context.Service<
  ViewShares,
  {
    // `link` is the connection the subscriber reads over, when it has one.
    readonly join: (
      key: string,
      read: Stream.Stream<Sent, unknown>,
      link: unknown,
    ) => Stream.Stream<unknown, unknown>;
    readonly hear: (key: string) => Effect.Effect<Heard, never, Scope.Scope>;
    // Done once each read that started after the ask has landed, or the read is
    // gone.
    readonly refresh: (prefix: string) => Effect.Effect<void>;
    // Shows the edit of what a live view shows, at once and to every
    // subscriber. For the caller that already holds what changed.
    readonly put: (
      key: string,
      edit: (value: never) => unknown,
    ) => Effect.Effect<void>;
    // Done once the link has acknowledged every value its views have sent so
    // far.
    readonly taken: (link: unknown) => Effect.Effect<void>;
  }
>()("sm/host/ViewShares") {}

const makeShares = Effect.gen(function* () {
  const reads = yield* RcMap.make({
    lookup: (shared: Shared) =>
      Stream.broadcast(shared.read, {
        capacity: 16,
        strategy: "sliding",
        replay: 1,
      }),
  });
  const hearers = new Map<string, Hearer>();
  const takers = new Set<Taker>();
  const takes = yield* SubscriptionRef.make(0);
  const took = SubscriptionRef.update(takes, (count) => count + 1);
  return ViewShares.of({
    // The link's reader pulls again only once it has written the last values
    // and the far end has acknowledged them (RpcServer's `supportsAck`).
    join: (key, read, link) =>
      Stream.transformPull(
        Stream.unwrap(RcMap.get(reads, new Shared(key, read))),
        (pull, scope) =>
          Effect.gen(function* () {
            const taker: Taker = { key, link, taken: 0 };
            let handed = 0;
            takers.add(taker);
            yield* Scope.addFinalizer(
              scope,
              Effect.suspend(() => {
                takers.delete(taker);
                return took;
              }),
            );
            return Effect.suspend(() => {
              if (taker.taken === handed) return pull;
              taker.taken = handed;
              return Effect.andThen(took, pull);
            }).pipe(
              Effect.map((sent) => {
                handed = Arr.lastNonEmpty(sent).at;
                return Arr.map(sent, (each) => each.value);
              }),
            );
          }),
      ),
    hear: Effect.fn("ViewShares.hear")(function* (key: string) {
      const hearer: Hearer = {
        asks: yield* PubSub.unbounded<void>(),
        asked: yield* Ref.make(0),
        landed: yield* SubscriptionRef.make(0),
        out: yield* Queue.unbounded<Sent, unknown>(),
        shows: NOTHING,
        sent: 0,
        laid: 0,
      };
      const asks = yield* PubSub.subscribe(hearer.asks);
      yield* Effect.acquireRelease(
        Effect.sync(() => hearers.set(key, hearer)),
        () =>
          SubscriptionRef.set(hearer.landed, Number.POSITIVE_INFINITY).pipe(
            Effect.andThen(
              Effect.suspend(() => {
                if (hearers.get(key) === hearer) hearers.delete(key);
                return took;
              }),
            ),
          ),
      );
      return {
        asked: Stream.fromSubscription(asks),
        landing: (read) =>
          Effect.flatMap(Ref.get(hearer.asked), (answers) =>
            showing(hearer, read).pipe(
              Effect.ensuring(
                SubscriptionRef.update(hearer.landed, (landed) =>
                  Math.max(landed, answers),
                ),
              ),
            ),
          ),
        sent: Stream.fromQueue(hearer.out),
        failed: (cause) => Effect.asVoid(Queue.failCause(hearer.out, cause)),
      } satisfies Heard;
    }),
    refresh: Effect.fn("ViewShares.refresh")(function* (prefix: string) {
      const matching = [...hearers].filter(([key]) => key.startsWith(prefix));
      yield* Effect.forEach(
        matching,
        ([, hearer]) =>
          Effect.gen(function* () {
            const ask = yield* Ref.modify(hearer.asked, (asked) => [
              asked + 1,
              asked + 1,
            ]);
            yield* PubSub.publish(hearer.asks, undefined);
            yield* SubscriptionRef.changes(hearer.landed).pipe(
              Stream.filter((landed) => landed >= ask),
              Stream.take(1),
              Stream.runDrain,
            );
          }),
        { concurrency: "unbounded", discard: true },
      );
    }),
    put: Effect.fn("ViewShares.put")(
      (key: string, edit: (value: never) => unknown) =>
        Effect.sync(() => {
          const hearer = hearers.get(key);
          if (hearer === undefined) return;
          hearer.laid += 1;
          if (hearer.shows !== NOTHING) {
            show(hearer, edit(hearer.shows as never));
          }
        }),
    ),
    taken: Effect.fn("ViewShares.taken")(function* (link: unknown) {
      const owed = [...takers].flatMap((taker) => {
        const sent = hearers.get(taker.key)?.sent ?? 0;
        return taker.link === link && taker.taken < sent
          ? [{ taker, sent }]
          : [];
      });
      if (owed.length === 0) return;
      yield* SubscriptionRef.changes(takes).pipe(
        Stream.filter(() =>
          owed.every(
            ({ taker, sent }) => taker.taken >= sent || !takers.has(taker),
          ),
        ),
        Stream.take(1),
        Stream.runDrain,
      );
    }),
  });
});

export const layer = Layer.effect(ViewShares, makeShares);

export type Signal =
  | { readonly kind: "store"; readonly tables: ReadonlySet<Table> }
  | { readonly kind: "push"; readonly push: HostPushes.Push };

// Signals that arrive during a read make one more read, not one each.
// Subscribers with the same key share the read.
export const view = <A, R = never>(
  key: string,
  read: () => Effect.Effect<A, unknown, R>,
  when: (signal: Signal) => boolean,
  options: Options = {},
): Stream.Stream<A, unknown, Services | R> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const shares = yield* ViewShares;
      const context = yield* Effect.context<Services | R>();
      const peer = yield* Effect.serviceOption(LinkPeer);
      return shares.join(
        key,
        reading(read, when, shares.hear(key), options).pipe(
          Stream.provideContext(context),
        ),
        Option.getOrUndefined(peer)?.closed,
      ) as Stream.Stream<A, unknown>;
    }),
  );

type Options = {
  readonly also?: Effect.Effect<Stream.Stream<unknown>, never, Scope.Scope>;
  readonly every?: Duration.Input;
};

const reading = <R>(
  read: () => Effect.Effect<unknown, unknown, R>,
  when: (signal: Signal) => boolean,
  hear: Effect.Effect<Heard, never, Scope.Scope>,
  options: Options,
): Stream.Stream<Sent, unknown, Services | R> =>
  Stream.unwrap(
    Effect.gen(function* () {
      // Subscribed before the first read, so nothing between is lost.
      const store = yield* (yield* StoreChanges.StoreChanges).subscribe;
      const pushes = yield* (yield* HostPushes.HostPushes).subscribe;
      const also = yield* options.also ?? Effect.succeed(Stream.empty);
      const { asked, landing, sent, failed } = yield* hear;
      const signals = Stream.merge(
        Stream.merge(
          store.pipe(
            Stream.map((tables): Signal => ({ kind: "store", tables })),
          ),
          pushes.pipe(Stream.map((push): Signal => ({ kind: "push", push }))),
        ).pipe(Stream.filter(when)),
        Stream.merge(also, asked),
      );
      const ticks =
        options.every === undefined
          ? Stream.empty
          : Stream.tick(options.every).pipe(Stream.drop(1));
      yield* Stream.succeed(undefined).pipe(
        Stream.concat(Stream.merge(signals, ticks)),
        Stream.buffer({ capacity: 1, strategy: "sliding" }),
        Stream.runForEach(() => landing(Effect.suspend(read))),
        Effect.catchCause(failed),
        Effect.forkScoped,
      );
      return sent;
    }),
  );

export const wrote =
  (...tables: readonly Table[]) =>
  (signal: Signal): boolean =>
    signal.kind === "store" && tables.some((table) => signal.tables.has(table));

export const pushed = <M extends ContractModule, K extends PushKeys<M>>(
  module: M,
  key: K,
  matches: (payload: PushProducerPayload<M, K>) => boolean = () => true,
) => {
  const channel = channelOf(callOf(module, key));
  return (signal: Signal): boolean =>
    signal.kind === "push" &&
    signal.push.channel === channel &&
    matches(signal.push.payload as PushProducerPayload<M, K>);
};

export const either =
  (...whens: readonly ((signal: Signal) => boolean)[]) =>
  (signal: Signal): boolean =>
    whens.some((when) => when(signal));

export const refresh = (prefix: string) =>
  Effect.flatMap(ViewShares, (shares) => shares.refresh(prefix));

export const put = <A>(key: string, edit: (value: A) => A) =>
  Effect.flatMap(ViewShares, (shares) => shares.put(key, edit));
