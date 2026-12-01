import type { Duplex } from "node:stream";
import type { ChannelEndpoint, ChannelHandle } from "@shigomori/contracts/link";
import { MAX_CHANNELS_PER_LINK } from "@shared/remote/link";
import type { HandlerContext } from "@shared/ipc/transport";
import { ChannelRefusedError } from "@shigomori/contracts/errors";

export type DuplexChannelOpts = {
  onClosed?: () => void;
};

export function bridgeDuplexToChannel(
  duplex: Duplex,
  attach: (endpoint: ChannelEndpoint) => ChannelHandle,
  opts: DuplexChannelOpts = {},
): ChannelHandle {
  let closed = false;
  const finish = (): void => {
    if (closed) return;
    closed = true;
    opts.onClosed?.();
  };
  const endpoint: ChannelEndpoint = {
    onData(data, consumed) {
      if (duplex.destroyed || duplex.writableEnded) {
        consumed();
        return;
      }
      duplex.write(
        Buffer.from(data.buffer, data.byteOffset, data.byteLength),
        () => consumed(),
      );
    },
    onEnd() {
      if (!duplex.destroyed && !duplex.writableEnded) duplex.end();
    },
    onReset() {
      duplex.destroy();
      finish();
    },
    onComplete: finish,
    onWritable() {
      duplex.resume();
    },
  };
  const handle = attach(endpoint);
  duplex.on("data", (chunk: Buffer) => {
    if (!handle.open) return;
    if (!handle.write(chunk)) duplex.pause();
  });
  let endedCleanly = false;
  duplex.on("end", () => {
    endedCleanly = true;
    handle.end();
  });
  // Prevent uncaught error before the trailing close.
  duplex.on("error", () => {});
  duplex.on("close", () => {
    // After a clean end, let buffered bytes drain instead of resetting the
    // channel.
    if (!endedCleanly) handle.reset();
    finish();
  });
  return handle;
}

// Split into pre-check (requireChannels) and post-await attach (attachFarEnd)
// because the connection can close or fill up mid-await.
export function requireChannels(
  ctx: HandlerContext,
  channelId: string,
): NonNullable<HandlerContext["channels"]> {
  const channels = ctx.channels;
  if (channels === undefined)
    throw new ChannelRefusedError({ reason: "no-byte-channels" });
  if (channels.has(channelId) || ctx.connection.aborted) {
    throw new ChannelRefusedError({ reason: "channel-taken" });
  }
  if (channels.size() >= MAX_CHANNELS_PER_LINK) {
    throw new ChannelRefusedError({ reason: "too-many-conns" });
  }
  return channels;
}

export function attachFarEnd(
  ctx: HandlerContext,
  channelId: string,
  duplex: Duplex,
  opts: DuplexChannelOpts = {},
): ChannelHandle {
  // Attached before requireChannels because destroying a rejected child stdio
  // emits error.
  duplex.on("error", () => {});
  try {
    const channels = requireChannels(ctx, channelId);
    return bridgeDuplexToChannel(
      duplex,
      (endpoint) => channels.attach(channelId, endpoint),
      opts,
    );
  } catch (error) {
    duplex.destroy();
    throw error;
  }
}
