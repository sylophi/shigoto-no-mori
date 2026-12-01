import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { answerWithin } from "@shigomori/engine/liveness";

export const busyWithin = <A, E>(
  busy: Effect.Effect<A, E>,
  deadline: Duration.Input,
): Effect.Effect<Option.Option<A>> =>
  answerWithin(busy, Duration.toMillis(deadline)).pipe(
    Effect.map(Option.flatMap(Exit.getSuccess)),
  );

// A failing probe still proves the host responded. Only silence past limit
// triggers silent().
export const watchHost = (options: {
  readonly probe: Effect.Effect<unknown, unknown>;
  readonly every: Duration.Input;
  readonly limit: Duration.Input;
  readonly watching: () => boolean;
  readonly silent: () => void;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep(options.every);
      if (!options.watching()) return;
      const answered = yield* answerWithin(
        options.probe,
        Duration.toMillis(options.limit),
      );
      if (!options.watching()) return;
      if (Option.isNone(answered)) return options.silent();
    }
  });

export const beats = (): {
  readonly beat: () => void;
  readonly next: Effect.Effect<void>;
} => {
  let waiting: Array<() => void> = [];
  return {
    beat: () => {
      const settled = waiting;
      waiting = [];
      for (const resolve of settled) resolve();
    },
    next: Effect.callback<void>((resume) => {
      const resolve = () => resume(Effect.void);
      waiting.push(resolve);
      return Effect.sync(() => {
        waiting = waiting.filter((other) => other !== resolve);
      });
    }),
  };
};
