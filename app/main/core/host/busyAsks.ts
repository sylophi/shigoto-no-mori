import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

export function busyAsks<H, B>(options: { readonly idle: B }) {
  let unanswered: H | null = null;
  return {
    // Records a host as kill-on-quit only when a quit-bound busy ask went
    // unanswered.
    ask: (
      host: H | null,
      answer: Effect.Effect<Option.Option<B>>,
      quitAfter: boolean,
    ) =>
      answer.pipe(
        Effect.tap((busy) =>
          Effect.sync(() => {
            if (quitAfter) unanswered = Option.isNone(busy) ? host : null;
          }),
        ),
        Effect.map(Option.getOrElse(() => options.idle)),
      ),
    kills: (running: H): boolean => unanswered === running,
  };
}
