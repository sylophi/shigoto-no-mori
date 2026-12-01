// Deterministic jitter-free backoff ladder (renderer runtime forbids
// Math.random).
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

export const BACKOFF_LADDER_MS: readonly [number, ...number[]] = [
  1_000, 2_000, 4_000, 8_000, 16_000,
];

const STABLE_CONNECTION_MS = 30_000;

export type Wake = {
  readonly wait: (delay: Duration.Duration) => Effect.Effect<void>;
  readonly now: () => void;
};

export function makeWake(): Wake {
  let waiting: Deferred.Deferred<void> | null = null;
  return {
    wait: (delay) =>
      Effect.suspend(() => {
        const cut = Deferred.makeUnsafe<void>();
        waiting = cut;
        return Effect.raceFirst(Effect.sleep(delay), Deferred.await(cut)).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              if (waiting === cut) waiting = null;
            }),
          ),
        );
      }),
    now: () => {
      if (waiting !== null) Deferred.doneUnsafe(waiting, Effect.void);
    },
  };
}

// Keep last in a Schedule pipe so earlier stages observe the real delay before
// wake.wait zeroes it.
export const wakeable =
  (wake: Wake) =>
  <Out, In, E, R>(
    schedule: Schedule.Schedule<Out, In, E, R>,
  ): Schedule.Schedule<Out, In, E, R> =>
    schedule.pipe(
      Schedule.modifyDelay(({ duration }) =>
        Effect.as(wake.wait(duration), Duration.zero),
      ),
    );

export const restartSchedule = (
  ladder: readonly [number, ...number[]],
): Schedule.Schedule<number, number> =>
  Schedule.fromStep(
    Effect.sync(() => {
      let attempt = 0;
      return (_now: number, uptimeMs: number) => {
        if (uptimeMs >= STABLE_CONNECTION_MS) attempt = 0;
        const delay = Duration.millis(backoffDelayMs(ladder, attempt));
        attempt += 1;
        return Effect.succeed([attempt, delay] as [number, Duration.Duration]);
      };
    }),
  );

export function backoffDelayMs(
  ladder: readonly [number, ...number[]],
  attempt: number,
): number {
  const index = Math.min(Math.max(attempt, 0), ladder.length - 1);
  return ladder[index] ?? ladder[0];
}
