import { sharingContract } from "@shigomori/contracts/modules/sharing";
import * as EngineConfig from "@shigomori/engine/Config";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HostPushes from "./HostPushes";

export class Sharing extends Context.Service<
  Sharing,
  {
    readonly current: Effect.Effect<boolean>;
    readonly now: () => boolean;
    readonly changes: Stream.Stream<boolean>;
    readonly set: (on: boolean) => Effect.Effect<void>;
  }
>()("sm/host/Sharing") {}

const make = Effect.gen(function* () {
  const config = yield* EngineConfig.Config;
  const pushes = yield* HostPushes.HostPushes;
  const written = yield* (yield* StoreChanges.StoreChanges).subscribe;
  const read = config
    .read({ kind: "device" })
    .pipe(Effect.map((doc) => doc?.["shareWithDevices"] !== false));
  const ref = yield* SubscriptionRef.make(yield* read);
  // Writes and re-reads settle under it, so a read that began before a write
  // never lands after it.
  const lock = yield* Semaphore.make(1);

  const settle = (on: boolean) =>
    Effect.gen(function* () {
      if ((yield* SubscriptionRef.get(ref)) === on) return;
      yield* SubscriptionRef.set(ref, on);
      yield* pushes.publish(sharingContract, "changed", on);
    });

  yield* written.pipe(
    Stream.filter((tables) => tables.has("device_config")),
    Stream.runForEach(() => lock.withPermits(1)(Effect.flatMap(read, settle))),
    Effect.forkScoped,
  );

  const set = Effect.fn("Sharing.set")(function* (on: boolean) {
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        yield* config
          .change({ kind: "device" }, (doc) => {
            const { shareWithDevices: _, ...rest } = doc;
            return on ? rest : { ...rest, shareWithDevices: false };
          })
          .pipe(Effect.orDie);
        yield* settle(on);
      }),
    );
  });

  return Sharing.of({
    current: SubscriptionRef.get(ref),
    now: () => SubscriptionRef.getUnsafe(ref),
    changes: SubscriptionRef.changes(ref),
    set,
  });
});

export const layer = Layer.effect(Sharing, make);
