import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import type { ChannelEndpoint, LinkChannels } from "@shigomori/contracts/link";
import {
  CHANNEL_CALLS_IN_FLIGHT,
  CHANNEL_MAX_READ_BYTES,
  CHANNEL_MAX_WRITE_BYTES,
} from "@shigomori/contracts/modules/link";

// Bytes ride numbered read and write calls, not a stream: the RPC client
// queues a stream's pieces in its socket's read loop, so a busy reader would
// stall the link's other calls.
export const CHANNEL_WINDOW_BYTES = 4 * 1024 * 1024;

// Delay-based congestion window (FAST TCP style): targets 20ms queueing so bulk
// transfers don't starve RPCs.
const QUEUE_TARGET_MS = 20;
const WINDOW_GAIN = 1 / 8;

type Window = {
  readonly bytes: number;
  answered(roundTripMs: number): void;
};

function makeWindow(callBytes: number): Window {
  const most = CHANNEL_CALLS_IN_FLIGHT * callBytes;
  let bytes = 2 * callBytes;
  let quickest = Number.POSITIVE_INFINITY;
  let starting = true;
  return {
    get bytes() {
      return bytes;
    },
    answered(roundTripMs) {
      const took = Math.max(roundTripMs, 0.01);
      quickest = Math.min(quickest, took);
      if (starting && took < quickest + QUEUE_TARGET_MS / 2) {
        bytes = Math.min(most, bytes + callBytes);
        return;
      }
      starting = false;
      const queue = Math.max(2 * callBytes, (bytes * QUEUE_TARGET_MS) / took);
      const target = (bytes * quickest) / took + queue;
      bytes += WINDOW_GAIN * (target - bytes);
      bytes = Math.min(most, Math.max(callBytes, bytes));
    },
  };
}

export type ChannelCalls = {
  readonly call: (
    tag: "link:write" | "link:end" | "link:reset",
    payload: unknown,
  ) => Effect.Effect<void, unknown>;
  readonly read: (
    channelId: string,
    seq: number,
  ) => Effect.Effect<Uint8Array, unknown>;
  readonly fork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>;
};

type Piece = Uint8Array | "end";

export function createChannelMux(calls: ChannelCalls): LinkChannels & {
  readonly closeAll: () => void;
} {
  type Channel = {
    readonly endpoint: ChannelEndpoint;
    readonly fibers: Fiber.Fiber<unknown, unknown>[];
    gone: boolean;
    sentEnd: boolean;
    receivedEnd: boolean;
  };
  const channels = new Map<string, Channel>();
  let dead = false;

  function finish(channelId: string, channel: Channel): void {
    channel.gone = true;
    if (channels.get(channelId) === channel) channels.delete(channelId);
    for (const fiber of channel.fibers) calls.fork(Fiber.interrupt(fiber));
  }

  function maybeComplete(channelId: string, channel: Channel): void {
    if (channel.gone || !channel.sentEnd || !channel.receivedEnd) return;
    finish(channelId, channel);
    channel.endpoint.onComplete?.();
  }

  function lost(channelId: string, channel: Channel): void {
    if (channel.gone) return;
    finish(channelId, channel);
    channel.endpoint.onReset();
  }

  return {
    attach(channelId, endpoint) {
      if (dead) throw new Error("the device link is gone");
      if (channels.has(channelId)) {
        throw new Error(`channel ${channelId} is already attached`);
      }
      const channel: Channel = {
        endpoint,
        fibers: [],
        gone: false,
        sentEnd: false,
        receivedEnd: false,
      };
      channels.set(channelId, channel);
      const queue = Effect.runSync(Queue.unbounded<Piece>());
      let queued = 0;
      let paused = false;

      const reading = makeWindow(CHANNEL_MAX_READ_BYTES);
      const reader = Effect.gen(function* () {
        const asked: Fiber.Fiber<Uint8Array, unknown>[] = [];
        let seq = 0;
        const ask = Effect.suspend(() => {
          const started = performance.now();
          return Effect.map(
            Effect.forkChild(
              calls
                .read(channelId, seq++)
                .pipe(
                  Effect.tap(() =>
                    Effect.sync(() =>
                      reading.answered(performance.now() - started),
                    ),
                  ),
                ),
            ),
            (fiber) => {
              asked.push(fiber);
            },
          );
        });
        const askWhileRoom = Effect.whileLoop({
          while: () =>
            asked.length < CHANNEL_CALLS_IN_FLIGHT &&
            (asked.length === 0 ||
              (asked.length + 1) * CHANNEL_MAX_READ_BYTES <= reading.bytes),
          body: () => ask,
          step: () => {},
        });
        for (;;) {
          yield* askWhileRoom;
          const data = yield* Fiber.join(
            asked.shift() as Fiber.Fiber<Uint8Array, unknown>,
          );
          if (data.byteLength === 0) return;
          yield* Effect.callback<void>((resume) => {
            if (channel.gone) return resume(Effect.void);
            endpoint.onData(data, () => resume(Effect.void));
          });
        }
      }).pipe(
        Effect.matchCause({
          onSuccess: () => {
            if (channel.gone) return;
            channel.receivedEnd = true;
            endpoint.onEnd();
            maybeComplete(channelId, channel);
          },
          onFailure: (cause) => {
            if (!Cause.hasInterruptsOnly(cause)) lost(channelId, channel);
          },
        }),
      );

      const writing = makeWindow(CHANNEL_MAX_WRITE_BYTES);
      let seq = 0;
      let sending = 0;
      let sendingBytes = 0;
      let answers = 0;
      let answered: (() => void) | null = null;
      const roomFor = (bytes: number) =>
        sending === 0 ||
        (sending < CHANNEL_CALLS_IN_FLIGHT &&
          sendingBytes + bytes <= writing.bytes);
      const anAnswer = (seen: number) =>
        Effect.callback<void>((resume) => {
          if (answers !== seen) return resume(Effect.void);
          answered = () => resume(Effect.void);
          return Effect.sync(() => {
            answered = null;
          });
        });
      const send = (data: Uint8Array) => {
        const started = performance.now();
        sending += 1;
        sendingBytes += data.byteLength;
        return calls.call("link:write", { channelId, seq: seq++, data }).pipe(
          Effect.matchCause({
            onSuccess: () => {
              writing.answered(performance.now() - started);
              queued -= data.byteLength;
              if (paused && queued === 0 && !channel.gone) {
                paused = false;
                endpoint.onWritable();
              }
            },
            onFailure: (cause) => {
              if (!Cause.hasInterruptsOnly(cause)) lost(channelId, channel);
            },
          }),
          Effect.ensuring(
            Effect.sync(() => {
              sending -= 1;
              sendingBytes -= data.byteLength;
              answers += 1;
              const wake = answered;
              answered = null;
              wake?.();
            }),
          ),
        );
      };
      const writer = Effect.gen(function* () {
        while (true) {
          const piece = yield* Queue.take(queue);
          if (piece === "end") {
            // oxlint-disable-next-line no-unmodified-loop-condition -- each answer lowers it
            while (sending > 0) yield* anAnswer(answers);
            if (channel.gone) return;
            yield* calls.call("link:end", { channelId });
            channel.sentEnd = true;
            maybeComplete(channelId, channel);
            return;
          }
          for (
            let offset = 0;
            offset < piece.byteLength;
            offset += CHANNEL_MAX_WRITE_BYTES
          ) {
            const data = piece.subarray(
              offset,
              offset + CHANNEL_MAX_WRITE_BYTES,
            );
            while (!roomFor(data.byteLength)) yield* anAnswer(answers);
            // Forked on the link scope so a channel reset lets in-flight writes
            // fail on their own.
            calls.fork(send(data));
          }
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (!Cause.hasInterruptsOnly(cause)) lost(channelId, channel);
          }),
        ),
      );

      channel.fibers.push(calls.fork(reader), calls.fork(writer));
      let ending = false;
      return {
        channelId,
        get open() {
          return !channel.gone;
        },
        write(data) {
          if (channel.gone || ending) return true;
          if (data.byteLength > 0) {
            queued += data.byteLength;
            Queue.offerUnsafe(queue, data);
          }
          if (queued > CHANNEL_WINDOW_BYTES) paused = true;
          return !paused;
        },
        end() {
          if (channel.gone || ending) return;
          ending = true;
          Queue.offerUnsafe(queue, "end");
        },
        reset() {
          if (channel.gone) return;
          finish(channelId, channel);
          calls.fork(Effect.ignore(calls.call("link:reset", { channelId })));
        },
      };
    },
    has: (channelId) => channels.has(channelId),
    size: () => channels.size,
    closeAll() {
      dead = true;
      for (const [channelId, channel] of channels) lost(channelId, channel);
    },
  };
}
