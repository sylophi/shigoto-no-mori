import {
  channelOf,
  type ContractCall,
  type ContractSchema,
  isPush,
  isInvoke,
} from "@shigomori/contracts/contract";
import {
  isContractError,
  isRemoteCallError,
} from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import type { Link } from "@shared/ipc/transport";
import type { FlatClient } from "@shigomori/engine/rpcClient";

export class RemoteDisconnectedError extends Error {
  readonly local: boolean;
  constructor(local = false) {
    super(
      local
        ? "lost the connection to the app's background process"
        : "remote device disconnected",
    );
    this.name = "RemoteDisconnectedError";
    this.local = local;
  }
}

export const isOwnAppDrop = (error: unknown): boolean =>
  error instanceof RemoteDisconnectedError && error.local;

// Caps concurrent invokes per link so renderer bursts don't flood the host with
// subprocesses.
export const LINK_CALLS_IN_FLIGHT = 48;

// Strict FIFO gate. Effect's Semaphore lets new arrivals barge ahead of
// waiters.
function fifoGate(permits: number) {
  type Ticket = { granted: boolean; wake?: () => void };
  let active = 0;
  const waiting = new Set<Ticket>();
  const release = () => {
    const next = waiting.values().next();
    if (next.done === true) {
      active -= 1;
      return;
    }
    waiting.delete(next.value);
    next.value.granted = true;
    next.value.wake?.();
  };
  return <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.suspend(() => {
        const ran = restore(effect).pipe(Effect.ensuring(Effect.sync(release)));
        if (active < permits) {
          active += 1;
          return ran;
        }
        const ticket: Ticket = { granted: false };
        waiting.add(ticket);
        const turn = Effect.callback<void>((resume) => {
          if (ticket.granted) resume(Effect.void);
          else ticket.wake = () => resume(Effect.void);
        });
        return restore(turn).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              if (ticket.granted) release();
              else waiting.delete(ticket);
            }),
          ),
          Effect.andThen(ran),
        );
      }),
    );
}

export type PushFanOut = {
  readonly emit: (channel: string, payload: unknown) => void;
  readonly pushes: (channel: string) => Stream.Stream<unknown>;
};

export function pushFanOut(): PushFanOut {
  const subscribers = new Map<string, Set<(payload: unknown) => void>>();
  return {
    emit(channel, payload) {
      for (const handler of subscribers.get(channel) ?? []) handler(payload);
    },
    pushes: (channel) =>
      Stream.callback<unknown>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const handler = (payload: unknown) => {
              Queue.offerUnsafe(queue, payload);
            };
            let handlers = subscribers.get(channel);
            if (handlers === undefined) {
              handlers = new Set();
              subscribers.set(channel, handlers);
            }
            handlers.add(handler);
            return handler;
          }),
          (handler) =>
            Effect.sync(() => subscribers.get(channel)?.delete(handler)),
        ),
      ),
  };
}

export const rpcLink = Effect.fnUntraced(function* (options: {
  readonly client: FlatClient;
  readonly group: RpcGroup.Any & {
    readonly requests: ReadonlyMap<string, ContractCall>;
  };
  readonly onPush?: (channel: string, payload: unknown) => void;
  readonly local?: boolean;
}): Effect.fn.Return<Link, never, Scope.Scope> {
  const { client, group } = options;
  const local = options.local === true;
  const dropped = droppedOn(local);
  const fanOut = pushFanOut();
  const gated = fifoGate(LINK_CALLS_IN_FLIGHT);
  for (const call of group.requests.values()) {
    if (!isPush(call)) continue;
    const channel = channelOf(call);
    yield* Stream.runForEach(
      client(channel, undefined) as Stream.Stream<unknown, unknown>,
      (payload) =>
        Effect.sync(() => {
          options.onPush?.(channel, payload);
          fanOut.emit(channel, payload);
        }),
    ).pipe(Effect.ignore, Effect.forkScoped({ startImmediately: true }));
  }
  return {
    call: (channel, input) => {
      const rpc = group.requests.get(channel);
      if (rpc === undefined || !isInvoke(rpc)) {
        return Effect.die(
          new Error(`No handler registered for channel "${channel}"`),
        );
      }
      return Effect.suspend(() =>
        (
          client(
            channel,
            Schema.decodeUnknownSync(rpc.payloadSchema as ContractSchema)(
              input,
            ),
          ) as Effect.Effect<unknown, unknown>
        ).pipe(
          Effect.catchDefect((defect) => {
            const error = dropped(defect);
            return error === undefined
              ? Effect.die(defect)
              : Effect.fail(error);
          }),
        ),
      ).pipe(Effect.mapError(failureOn(local)), gated);
    },
    view: (channel, input) => {
      const rpc = group.requests.get(channel);
      if (rpc === undefined || isInvoke(rpc) || isPush(rpc)) {
        return Stream.die(
          new Error(`No view registered for channel "${channel}"`),
        );
      }
      return Stream.suspend(() =>
        (
          client(
            channel,
            Schema.decodeUnknownSync(rpc.payloadSchema as ContractSchema)(
              input,
            ),
          ) as Stream.Stream<unknown, unknown>
        ).pipe(
          Stream.catchDefect((defect) => {
            const error = dropped(defect);
            return error === undefined
              ? Stream.die(defect)
              : Stream.fail(error);
          }),
        ),
      ).pipe(Stream.mapError(failureOn(local)));
    },
    pushes: fanOut.pushes,
  };
});

// Effect's Socket transport raises write failures on disconnect as defects.
const droppedOn = (local: boolean) => (defect: unknown) =>
  Socket.isSocketError(defect) ? new RemoteDisconnectedError(local) : undefined;

const failureOn =
  (local: boolean) =>
  (error: unknown): unknown => {
    if (isContractError(error) || isRemoteCallError(error)) return error;
    if (Predicate.isTagged(error, "RpcClientError")) {
      return new RemoteDisconnectedError(local);
    }
    return error instanceof Error ? error : new Error(String(error));
  };
