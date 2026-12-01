import type { ContractModule } from "@shigomori/contracts/contract";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import type { LinkChannels } from "@shigomori/contracts/link";
import type { PushKeys, PushProducerPayload } from "@shigomori/contracts/types";

export type Link = {
  readonly call: (
    channel: string,
    input: unknown,
  ) => Effect.Effect<unknown, unknown>;
  readonly view: (
    channel: string,
    input: unknown,
  ) => Stream.Stream<unknown, unknown>;
  readonly pushes: (channel: string) => Stream.Stream<unknown>;
};

export type HandlerContext = {
  notifier<M extends ContractModule, K extends PushKeys<M>>(
    module: M,
    key: K,
  ): (payload: PushProducerPayload<M, K>) => void;
  connection: AbortSignal;
  // Authenticated peer deviceId. Set only on remote device links so local
  // callers fail closed.
  callerDeviceId?: string;
  windowId?: number;
  channels?: LinkChannels;
};

export function isRemoteCaller(
  ctx: Pick<HandlerContext, "callerDeviceId">,
): boolean {
  return ctx.callerDeviceId !== undefined;
}
