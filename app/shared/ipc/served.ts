import {
  type ContractCall,
  type ContractModule,
  callsOf,
  channelOf,
  isInvoke,
  isPush,
  keyOf,
} from "@shigomori/contracts/contract";
import { type CallFailure, callFailureOf } from "@shigomori/contracts/errors";
import type {
  EffectHandlers,
  Handlers,
  ViewHandlers,
} from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import type { HandlerContext } from "./transport";

export type Invoke = (
  input: unknown,
  ctx: HandlerContext,
) => Effect.Effect<unknown, CallFailure>;

type View = (input: unknown) => Stream.Stream<unknown, unknown>;

export type Served = {
  readonly serve: <M extends ContractModule>(
    module: M,
    handlers: Handlers<M, HandlerContext> | EffectHandlers<M, HandlerContext>,
  ) => void;
  readonly view: <M extends ContractModule>(
    module: M,
    views: ViewHandlers<M, never>,
  ) => void;
  readonly invokeOf: (call: ContractCall) => Invoke | undefined;
  readonly viewOf: (call: ContractCall) => View | undefined;
};

export function createServed(): Served {
  const invokes = new Map<string, Invoke>();
  const views = new Map<string, View>();
  const once = (call: ContractCall) => {
    const channel = channelOf(call);
    if (invokes.has(channel) || views.has(channel)) {
      throw new Error(`${channel} is served already`);
    }
    return channel;
  };
  const mount = (
    call: ContractCall,
    handler: (input: unknown, ctx: HandlerContext) => unknown,
  ) => {
    invokes.set(once(call), (input, ctx) =>
      Effect.try({
        try: () => handler(input, ctx),
        catch: callFailureOf,
      }).pipe(
        Effect.flatMap((answer) =>
          Effect.isEffect(answer)
            ? (answer as Effect.Effect<unknown, unknown>)
            : Effect.tryPromise({
                try: async () => answer,
                catch: callFailureOf,
              }),
        ),
        Effect.mapError(callFailureOf),
      ),
    );
  };
  type ByKey = Record<
    string,
    ((input: unknown, ctx: HandlerContext) => unknown) | undefined
  >;
  return {
    serve(module, handlers) {
      const byKey = handlers as ByKey;
      const calls = callsOf(module).filter(isInvoke);
      const missing = calls.find((call) => byKey[keyOf(call)] === undefined);
      if (missing !== undefined) {
        throw new Error(`no handler for ${channelOf(missing)}`);
      }
      for (const call of calls) {
        const handler = byKey[keyOf(call)];
        if (handler !== undefined) mount(call, handler);
      }
    },
    view(module, handlers) {
      const byKey = handlers as Record<string, View | undefined>;
      for (const call of callsOf(module)) {
        if (isPush(call) || isInvoke(call)) continue;
        const view = byKey[keyOf(call)];
        if (view === undefined) continue;
        views.set(once(call), view);
      }
    },
    invokeOf: (call) => invokes.get(channelOf(call)),
    viewOf: (call) => views.get(channelOf(call)),
  };
}
