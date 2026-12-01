import type { Socket } from "node:net";
import {
  callFailureOf,
  ForwardConnectFailedError,
} from "@shigomori/contracts/errors";
import { messageOf } from "@shigomori/engine/errorDocument";
import * as Effect from "effect/Effect";
import { forwardContract } from "@shigomori/contracts/modules/forward";
import type { HandlerContext } from "@shared/ipc/transport";
import type { EffectHandlers } from "@shigomori/contracts/types";
import { dialLoopback } from "@host/lib/net";
import { attachFarEnd, requireChannels } from "@host/socket/channelStreams";

const DIAL_TIMEOUT_MS = 5_000;

export const forwardHandlers: EffectHandlers<
  typeof forwardContract,
  HandlerContext
> = {
  open: ({ port, channelId }, ctx) =>
    Effect.tryPromise({
      try: () => open(port, channelId, ctx),
      catch: callFailureOf,
    }),
};

async function open(port: number, channelId: string, ctx: HandlerContext) {
  requireChannels(ctx, channelId);
  // Loopback only so the host is never used as a hop to its local network.
  let socket: Socket;
  try {
    socket = await dialLoopback(port, DIAL_TIMEOUT_MS);
  } catch (error) {
    throw new ForwardConnectFailedError({
      port,
      reason: messageOf(error),
    });
  }
  socket.setNoDelay(true);
  attachFarEnd(ctx, channelId, socket);
}
