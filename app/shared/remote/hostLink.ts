import type { HostAddress } from "@shigomori/contracts/modules/window";
import { errorMessageOf } from "@shigomori/contracts/errors";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type { Link } from "@shared/ipc/transport";
import { log } from "@shared/log";
import { dialHost, type OpenClientSocket } from "./deviceLink";
import { pushFanOut } from "./rpcTransport";

const DIAL_DEADLINE_MS = 10_000;
const REDIAL = Schedule.min([
  Schedule.exponential("100 millis", 2.5),
  Schedule.spaced("5 seconds"),
]);

export const hostLink = Effect.fnUntraced(function* (options: {
  readonly address: Effect.Effect<HostAddress, unknown>;
  readonly appVersion: string;
  readonly openSocket: OpenClientSocket;
  readonly onAnswering?: (answering: boolean) => void;
}): Effect.fn.Return<
  Link & {
    readonly reconnect: Effect.Effect<void>;
  },
  never,
  Scope.Scope
> {
  const fanOut = pushFanOut();
  const current = yield* Ref.make(yield* Deferred.make<Link>());
  const reconnects = yield* Queue.sliding<void>(1);

  yield* Effect.gen(function* () {
    const { port, token, deviceId } = yield* options.address;
    // Drop stale reconnect signals queued before this dial so they don't
    // immediately close the new link.
    yield* Queue.clear(reconnects);
    const dialed = yield* dialHost({
      url: `ws://127.0.0.1:${port}`,
      token,
      appVersion: options.appVersion,
      localDeviceId: deviceId,
      openSocket: options.openSocket,
      deadlineMs: DIAL_DEADLINE_MS,
      onPush: fanOut.emit,
    });
    yield* Deferred.succeed(yield* Ref.get(current), dialed.link);
    options.onAnswering?.(true);
    const dropped = yield* Effect.raceFirst(
      dialed.dropped.pipe(Effect.as(true)),
      Queue.take(reconnects).pipe(Effect.as(false)),
    );
    yield* Ref.set(current, yield* Deferred.make<Link>());
    if (dropped) options.onAnswering?.(false);
  }).pipe(
    Effect.scoped,
    Effect.tapError((error) =>
      Effect.sync(() =>
        log.warn(
          `[host] could not reach this machine's host, dialing again: ${errorMessageOf(error)}`,
        ),
      ),
    ),
    Effect.retry(REDIAL),
    Effect.forever,
    Effect.forkScoped,
  );

  const up = Effect.flatMap(Ref.get(current), Deferred.await);
  return {
    call: (channel, input) =>
      Effect.flatMap(up, (link) => link.call(channel, input)),
    view: (channel, input) =>
      Stream.unwrap(Effect.map(up, (link) => link.view(channel, input))),
    pushes: fanOut.pushes,
    reconnect: Queue.offer(reconnects, undefined).pipe(Effect.asVoid),
  };
});

export function connectHost(options: {
  readonly address: () => Promise<HostAddress>;
  readonly appVersion: string;
  readonly openSocket: OpenClientSocket;
}): Link & { readonly reconnect: () => void } {
  return Effect.runSync(
    Effect.gen(function* () {
      const runFork = yield* FiberSet.makeRuntime<never>();
      const link = yield* hostLink({
        ...options,
        address: Effect.tryPromise(options.address),
      });
      return {
        ...link,
        reconnect: () => {
          runFork(link.reconnect);
        },
      };
    }).pipe(Scope.provide(Scope.makeUnsafe())),
  );
}
