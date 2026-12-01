// A start that throws is logged and the rest of the graph still comes
// up: a failed build would close the graph's scope, running the quit's
// finalizers under a live app.
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

const traced = (step: "start" | "stop", name: string) =>
  Effect.withSpan(`Lifetime.${step}`, { attributes: { subsystem: name } });

const started = (name: string, start: Effect.Effect<void>) =>
  start.pipe(
    traced("start", name),
    Effect.catchCause((cause) =>
      Effect.logError(`[boot] ${name} failed to start:`, Cause.squash(cause)),
    ),
  );

export const starts = (name: string, start: () => void) =>
  Layer.effectDiscard(started(name, Effect.sync(start)));

export const lifetime = (
  name: string,
  start: Effect.Effect<void>,
  stop: () => void,
) =>
  Layer.effectDiscard(
    Effect.acquireRelease(started(name, start), () =>
      Effect.sync(stop).pipe(traced("stop", name)),
    ),
  );

export const onQuit = <R>(name: string, stop: Effect.Effect<void, never, R>) =>
  Layer.effectDiscard(
    Effect.addFinalizer(() => stop.pipe(traced("stop", name))),
  );
