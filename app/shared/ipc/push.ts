import {
  callOf,
  type ContractModule,
  channelOf,
  isPush,
  nameOf,
  payloadOf,
} from "@shigomori/contracts/contract";
import type { PushKeys, PushProducerPayload } from "@shigomori/contracts/types";
import * as Schema from "effect/Schema";

export function resolvePush<M extends ContractModule, K extends PushKeys<M>>(
  module: M,
  key: K,
  payload: PushProducerPayload<M, K>,
): { channel: string; payload: unknown } {
  const call = callOf(module, key);
  if (!isPush(call)) {
    throw new Error(`${nameOf(module)}:${key} is not a push`);
  }
  return {
    channel: channelOf(call),
    payload: Schema.decodeUnknownSync(payloadOf(call))(payload),
  };
}
