// Judged only on time the far end had while this end ran (EFFECT.md,
// section 8).
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { elapsedMillis } from "./elapsed.ts";

// Later than this means this end was not running (throttled timers, a
// sleep, a stopped process).
const LATE_MS = 5_000;

const readClocks = Effect.all({
  wall: Clock.currentTimeMillis,
  mono: elapsedMillis,
});

// A wait whose limit came late by either clock asks again rather than say
// none.
export const answerWithin = Effect.fnUntraced(function* <A, E, R>(
  ask: Effect.Effect<A, E, R>,
  timeoutMs: number,
) {
  while (true) {
    const before = yield* readClocks;
    const answer = yield* ask.pipe(
      Effect.exit,
      Effect.timeoutOption(timeoutMs),
    );
    if (Option.isSome(answer)) return answer;
    const after = yield* readClocks;
    const late =
      Math.max(after.wall - before.wall, after.mono - before.mono) >
      timeoutMs + LATE_MS;
    if (!late) return answer;
  }
});
