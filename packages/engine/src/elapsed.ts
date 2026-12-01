// Monotonic, so no step of the wall clock moves it. On macOS it also stands
// still while the machine sleeps.
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

const NANOS_PER_MILLI = 1_000_000n;

export const elapsedMillisUnsafe = (clock: Clock.Clock): number =>
  Number(clock.monotonicTimeNanosUnsafe() / NANOS_PER_MILLI);

export const elapsedMillis: Effect.Effect<number> = Clock.clockWith((clock) =>
  Effect.sync(() => elapsedMillisUnsafe(clock)),
);
