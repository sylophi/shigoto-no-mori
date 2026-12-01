// For code reading a layer from outside the graph: a call before the
// layer is up waits for it.
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { errorMessageOf } from "@shigomori/contracts/errors";

export class LayerDownError extends Schema.TaggedError<LayerDownError>()(
  "LayerDownError",
  { name: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `${this.name} ${this.reason}.`;
  }
}

export const layerLatch = <T>(name: string) => {
  let ready = Deferred.makeUnsafe<T, LayerDownError>();
  let current: T | undefined;
  const settle = (exit: Exit.Exit<T, LayerDownError>) => {
    // A settled latch (a layer built again, or stopped) starts over.
    if (!Deferred.doneUnsafe(ready, exit)) {
      ready = Deferred.makeUnsafe<T, LayerDownError>();
      Deferred.doneUnsafe(ready, exit);
    }
  };
  return {
    get: Effect.suspend(() => Deferred.await(ready)),
    now: (): T | undefined => current,
    provide: <E, R>(acquire: Effect.Effect<T, E, R>) =>
      acquire.pipe(
        Effect.tap((value) =>
          Effect.sync(() => {
            current = value;
            settle(Exit.succeed(value));
          }),
        ),
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            settle(
              Exit.fail(
                new LayerDownError({
                  name,
                  reason: `failed to start: ${errorMessageOf(Cause.squash(cause))}`,
                }),
              ),
            ),
          ),
        ),
        Effect.tap(() =>
          Effect.addFinalizer(() =>
            Effect.sync(() => {
              current = undefined;
              settle(
                Exit.fail(
                  new LayerDownError({ name, reason: "stopped with the app" }),
                ),
              );
            }),
          ),
        ),
      ),
  };
};
