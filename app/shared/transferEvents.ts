// A transfer crosses a wire as its progress and then its result. Ending the
// stream interrupts the run.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { SyncPullProgress } from "@shigomori/contracts/modules/sync";

type Progress = (frame: SyncPullProgress) => void;

type TransferEvent<A> =
  | { readonly _tag: "progress"; readonly progress: SyncPullProgress }
  | { readonly _tag: "result"; readonly result: A };

export const asEvents = <A, E, R>(
  run: (progress: Progress) => Effect.Effect<A, E, R>,
): Stream.Stream<TransferEvent<A>, E, R> =>
  Stream.callback<TransferEvent<A>, E, R>((queue) =>
    run((progress) =>
      Queue.offerUnsafe(queue, { _tag: "progress", progress }),
    ).pipe(
      Effect.flatMap((result) =>
        Queue.offer(queue, { _tag: "result", result }),
      ),
      Effect.andThen(Queue.end(queue)),
    ),
  );

export const followed = <A, E, R>(
  events: Stream.Stream<TransferEvent<A>, E, R>,
  progress: Progress,
): Effect.Effect<A, E, R> =>
  // The result is the answer once it is here, whatever the stream does next.
  Stream.runFold(
    Stream.takeUntil(events, Predicate.isTagged("result")),
    (): Option.Option<A> => Option.none(),
    (answer, event) => {
      if (Predicate.isTagged(event, "result")) return Option.some(event.result);
      progress(event.progress);
      return answer;
    },
  ).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.die("a transfer ended without its result"),
        onSome: Effect.succeed,
      }),
    ),
  );
