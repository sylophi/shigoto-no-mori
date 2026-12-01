import { callFailureOf } from "@shigomori/contracts/errors";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as PeerDevice from "@host/lib/PeerDevice";
import type * as HostAccount from "@host/lib/HostAccount";
import type * as MirrorDaemon from "@host/mirror/MirrorDaemon";
import type * as Loopback from "@host/socket/Loopback";
import type * as DeviceLink from "@host/socket/DeviceLink";
import type { HostServices } from "./services";

export type GraphServices =
  | HostServices
  | HostAccount.HostAccount
  | DeviceLink.DeviceLink
  | Loopback.Loopback
  | PeerDevice.PeerDevice
  | MirrorDaemon.MirrorDaemon;

class GraphDownError extends Schema.TaggedError<GraphDownError>()(
  "GraphDownError",
  { reason: Schema.String },
) {
  override get message(): string {
    return `The app ${this.reason}.`;
  }
}

type RunPromise = <A, E>(
  effect: Effect.Effect<A, E, GraphServices>,
) => Promise<A>;

let ready = Deferred.makeUnsafe<
  { context: Context.Context<GraphServices>; run: RunPromise },
  GraphDownError
>();
let current: Context.Context<GraphServices> | undefined;

const settle = (
  exit: Exit.Exit<
    { context: Context.Context<GraphServices>; run: RunPromise },
    GraphDownError
  >,
) => {
  if (!Deferred.doneUnsafe(ready, exit)) {
    ready = Deferred.makeUnsafe();
    Deferred.doneUnsafe(ready, exit);
  }
};

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const context = yield* Effect.context<GraphServices>();
    const run: RunPromise = yield* FiberSet.makeRuntimePromise<GraphServices>();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        current = undefined;
        settle(Exit.fail(new GraphDownError({ reason: "stopped" })));
      }),
    );
    current = context;
    settle(Exit.succeed({ context, run }));
  }),
);

export const failed = (reason: string): void => {
  settle(
    Exit.fail(new GraphDownError({ reason: `failed to start: ${reason}` })),
  );
};

export const services = Effect.suspend(() => Deferred.await(ready)).pipe(
  Effect.map((up) => up.context),
  Effect.mapError(callFailureOf),
);

export const run = <A, E>(
  effect: Effect.Effect<A, E, GraphServices>,
): Promise<A> =>
  Effect.runPromise(Deferred.await(ready)).then((up) => up.run(effect));

export const runIfUp = (
  effect: Effect.Effect<void, never, GraphServices>,
): Promise<void> =>
  current === undefined
    ? Promise.resolve()
    : run(effect).catch(() => undefined);

export const readNow = <A>(
  effect: Effect.Effect<A, never, GraphServices>,
  orElse: () => A,
): A =>
  current === undefined ? orElse() : Effect.runSyncWith(current)(effect);
