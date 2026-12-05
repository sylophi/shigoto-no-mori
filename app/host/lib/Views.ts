import {
  callOf,
  channelOf,
  type ContractModule,
} from "@shigomori/contracts/contract";
import type { PushKeys, PushProducerPayload } from "@shigomori/contracts/types";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import type { Table } from "@shigomori/engine/StoreChanges";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as RcMap from "effect/RcMap";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HostPushes from "./HostPushes";

export type Services =
  | StoreChanges.StoreChanges
  | HostPushes.HostPushes
  | ViewShares;

// Equal by key alone, so a subscriber finds the read already running for it.
class Shared implements Equal.Equal {
  readonly key: string;
  readonly read: Stream.Stream<unknown, unknown>;
  constructor(key: string, read: Stream.Stream<unknown, unknown>) {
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

const NOTHING = Symbol("nothing shown yet");

// The last answered ask is all of them once the read is gone, so no refresh
// waits on it. A read and a put each write `shows` and `puts` in one
// synchronous step, so neither lands across the other.
type Hearer = {
  readonly asks: PubSub.PubSub<void>;
  readonly asked: Ref.Ref<number>;
  readonly landed: SubscriptionRef.SubscriptionRef<number>;
  readonly out: Queue.Queue<unknown, unknown>;
  shows: unknown;
  puts: number;
};

type Heard = {
  readonly asked: Stream.Stream<void>;
  // Shows what the read answers, unless a put crossed it: that read may have
  // begun before the change the put shows, and the put asked for another.
  readonly landing: <E, R>(
    read: Effect.Effect<unknown, E, R>,
  ) => Effect.Effect<void, E, R>;
  readonly shown: Stream.Stream<unknown, unknown>;
};

const show = (hearer: Hearer, value: unknown): void => {
  if (hearer.shows !== NOTHING && Equal.equals(hearer.shows, value)) return;
  hearer.shows = value;
  Queue.offerUnsafe(hearer.out, value);
};

const ask = (hearer: Hearer) =>
  Ref.updateAndGet(hearer.asked, (asked) => asked + 1).pipe(
    Effect.tap(() => PubSub.publish(hearer.asks, undefined)),
  );

// A late subscriber starts from the current value. A slow one skips to the
// latest, which is all a view promises.
export class ViewShares extends Context.Service<
  ViewShares,
  {
    readonly join: (
      key: string,
      read: Stream.Stream<unknown, unknown>,
    ) => Stream.Stream<unknown, unknown>;
    readonly hear: (key: string) => Effect.Effect<Heard, never, Scope.Scope>;
    // Done once each read that started after the ask has landed, or the read is
    // gone.
    readonly refresh: (prefix: string) => Effect.Effect<void>;
    // Shows the edit of what a live view shows, to every subscriber and at
    // once, and asks the view to read again. The edit is a hint from a caller
    // that holds what changed: the read that follows is what stays.
    readonly put: (
      key: string,
      edit: (value: never) => unknown,
    ) => Effect.Effect<void>;
    // What a live view shows now, which a subscriber may not have got yet.
    readonly showing: (key: string) => unknown;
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
  return ViewShares.of({
    join: (key, read) => Stream.unwrap(RcMap.get(reads, new Shared(key, read))),
    hear: Effect.fn("ViewShares.hear")(function* (key: string) {
      const hearer: Hearer = {
        asks: yield* PubSub.unbounded<void>(),
        asked: yield* Ref.make(0),
        landed: yield* SubscriptionRef.make(0),
        out: yield* Queue.unbounded<unknown, unknown>(),
        shows: NOTHING,
        puts: 0,
      };
      const asks = yield* PubSub.subscribe(hearer.asks);
      yield* Effect.acquireRelease(
        Effect.sync(() => hearers.set(key, hearer)),
        () =>
          SubscriptionRef.set(hearer.landed, Number.POSITIVE_INFINITY).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (hearers.get(key) === hearer) hearers.delete(key);
              }),
            ),
          ),
      );
      return {
        asked: Stream.fromSubscription(asks),
        landing: (read) =>
          Effect.flatMap(Ref.get(hearer.asked), (answers) =>
            Effect.suspend(() => {
              const puts = hearer.puts;
              return Effect.map(read, (value) => {
                if (hearer.puts === puts) show(hearer, value);
              });
            }).pipe(
              Effect.onError((cause) => Queue.failCause(hearer.out, cause)),
              Effect.ensuring(
                SubscriptionRef.update(hearer.landed, (landed) =>
                  Math.max(landed, answers),
                ),
              ),
            ),
          ),
        shown: Stream.fromQueue(hearer.out),
      } satisfies Heard;
    }),
    refresh: Effect.fn("ViewShares.refresh")(function* (prefix: string) {
      const matching = [...hearers].filter(([key]) => key.startsWith(prefix));
      yield* Effect.forEach(
        matching,
        ([, hearer]) =>
          Effect.flatMap(ask(hearer), (asked) =>
            SubscriptionRef.changes(hearer.landed).pipe(
              Stream.filter((landed) => landed >= asked),
              Stream.take(1),
              Stream.runDrain,
            ),
          ),
        { concurrency: "unbounded", discard: true },
      );
    }),
    put: Effect.fn("ViewShares.put")(function* (
      key: string,
      edit: (value: never) => unknown,
    ) {
      const hearer = hearers.get(key);
      if (hearer === undefined) return;
      hearer.puts += 1;
      if (hearer.shows !== NOTHING) show(hearer, edit(hearer.shows as never));
      yield* ask(hearer);
    }),
    showing: (key) => hearers.get(key)?.shows,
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
      return shares.join(
        key,
        reading(read, when, shares.hear(key), options).pipe(
          Stream.provideContext(context),
        ),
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
): Stream.Stream<unknown, unknown, Services | R> =>
  Stream.unwrap(
    Effect.gen(function* () {
      // Subscribed before the first read, so nothing between is lost.
      const store = yield* (yield* StoreChanges.StoreChanges).subscribe;
      const pushes = yield* (yield* HostPushes.HostPushes).subscribe;
      const also = yield* options.also ?? Effect.succeed(Stream.empty);
      const { asked, landing, shown } = yield* hear;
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
        // A failed read has ended the view through `shown` already.
        Effect.ignoreCause,
        Effect.forkScoped,
      );
      return shown;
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

// For a handler whose call changed what the views under `prefix` serve
// (EFFECT.md, section 10). Bounded, so a read that stalls on a locked index or
// an unmounted volume delays the answer and never withholds it.
export const reread = (prefix: string) =>
  refresh(prefix).pipe(Effect.timeoutOption("2 seconds"), Effect.asVoid);

export const put = <A>(key: string, edit: (value: A) => A) =>
  Effect.flatMap(ViewShares, (shares) => shares.put(key, edit));
