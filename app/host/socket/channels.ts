import {
  ChannelRefusedError,
  RemoteCallError,
  type CallFailureSchema,
} from "@shigomori/contracts/errors";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type {
  ChannelEndpoint,
  ChannelHandle,
  LinkChannels,
} from "@shigomori/contracts/link";
import {
  CHANNEL_CALLS_IN_FLIGHT,
  CHANNEL_MAX_READ_BYTES,
} from "@shigomori/contracts/modules/link";
import { CHANNEL_WINDOW_BYTES } from "@shared/remote/channels";
import { MAX_CHANNELS_PER_LINK } from "@shared/remote/link";

// Caller may start reading before the open handler attaches this end.
const ATTACH_WAIT_MS = 60_000;

// Caps remembered dropped or pre-reset channel ids so late attaches return
// closed.
const MAX_TOMBSTONES = 64;

type Failure = typeof CallFailureSchema.Type;

const refused = (text: string) => new RemoteCallError({ text });

function outOfTurn(kind: string, seq: number, next: number): string | null {
  if (seq < next) return `${kind} ${seq} came twice`;
  if (seq >= next + CHANNEL_CALLS_IN_FLIGHT) {
    return `${kind} ${seq} is further ahead than ${CHANNEL_CALLS_IN_FLIGHT}`;
  }
  return null;
}

type Channel = {
  readonly endpoint: ChannelEndpoint;
  readonly outbound: Uint8Array[];
  queued: number;
  paused: boolean;
  nextRead: number;
  readonly reads: Map<
    number,
    (answer: Effect.Effect<Uint8Array, Failure>) => void
  >;
  nextSeq: number;
  readonly early: Map<number, () => void>;
  sentEnd: boolean;
  readEnd: boolean;
  receivedEnd: boolean;
  gone: boolean;
};

function takeBatch(channel: Channel): Uint8Array {
  const first = channel.outbound[0];
  if (first === undefined) return new Uint8Array(0);
  if (first.byteLength >= CHANNEL_MAX_READ_BYTES) {
    if (first.byteLength === CHANNEL_MAX_READ_BYTES) channel.outbound.shift();
    else channel.outbound[0] = first.subarray(CHANNEL_MAX_READ_BYTES);
    return first.subarray(0, CHANNEL_MAX_READ_BYTES);
  }
  let size = 0;
  let count = 0;
  for (const piece of channel.outbound) {
    if (size + piece.byteLength > CHANNEL_MAX_READ_BYTES) break;
    size += piece.byteLength;
    count += 1;
  }
  if (count === 1) return channel.outbound.shift() as Uint8Array;
  const batch = new Uint8Array(size);
  let offset = 0;
  for (const piece of channel.outbound.splice(0, count)) {
    batch.set(piece, offset);
    offset += piece.byteLength;
  }
  return batch;
}

export type HostChannels = LinkChannels & {
  readonly read: (
    channelId: string,
    seq: number,
  ) => Effect.Effect<Uint8Array, Failure>;
  readonly write: (
    channelId: string,
    seq: number,
    data: Uint8Array,
  ) => Effect.Effect<void, Failure>;
  readonly end: (channelId: string) => Effect.Effect<void, Failure>;
  readonly reset: (channelId: string) => Effect.Effect<void>;
  readonly dropAll: () => void;
  readonly closeAll: () => void;
};

export function makeHostChannels(): HostChannels {
  const channels = new Map<string, Channel>();
  const waiting = new Map<string, Deferred.Deferred<Channel, Failure>>();
  const tombstones = new Set<string>();
  let dead = false;

  function tombstone(channelId: string): void {
    if (tombstones.size >= MAX_TOMBSTONES) {
      const oldest = tombstones.values().next().value;
      if (oldest !== undefined) tombstones.delete(oldest);
    }
    tombstones.add(channelId);
  }

  function remove(channelId: string, channel: Channel): void {
    channel.gone = true;
    if (channels.get(channelId) === channel) channels.delete(channelId);
  }

  function maybeComplete(channelId: string, channel: Channel): void {
    if (channel.gone || !channel.readEnd || !channel.receivedEnd) return;
    remove(channelId, channel);
    channel.endpoint.onComplete?.();
  }

  function drop(channelId: string, channel: Channel): void {
    if (channel.gone) return;
    remove(channelId, channel);
    tombstone(channelId);
    channel.outbound.length = 0;
    const failed = Effect.fail(refused(`channel ${channelId} was reset`));
    for (const answer of channel.reads.values()) answer(failed);
    channel.reads.clear();
  }

  function serveReads(channelId: string, channel: Channel): void {
    for (;;) {
      const answer = channel.reads.get(channel.nextRead);
      if (answer === undefined) return;
      if (channel.outbound.length === 0 && !channel.sentEnd) return;
      channel.reads.delete(channel.nextRead);
      channel.nextRead += 1;
      const bytes = takeBatch(channel);
      if (bytes.byteLength === 0) {
        answer(Effect.succeed(bytes));
        if (!channel.readEnd) {
          channel.readEnd = true;
          maybeComplete(channelId, channel);
        }
        continue;
      }
      channel.queued -= bytes.byteLength;
      answer(Effect.succeed(bytes));
      if (channel.paused && channel.queued === 0 && !channel.gone) {
        channel.paused = false;
        channel.endpoint.onWritable();
      }
    }
  }

  const awaitChannel = (channelId: string) =>
    Effect.suspend(() => {
      const channel = channels.get(channelId);
      if (channel !== undefined) return Effect.succeed(channel);
      if (dead || tombstones.has(channelId)) {
        return Effect.fail(refused(`channel ${channelId} is gone`));
      }
      let deferred = waiting.get(channelId);
      if (deferred === undefined) {
        deferred = Deferred.makeUnsafe<Channel, Failure>();
        waiting.set(channelId, deferred);
      }
      return Deferred.await(deferred).pipe(
        Effect.timeoutOrElse({
          duration: ATTACH_WAIT_MS,
          orElse: () =>
            Effect.fail(refused(`channel ${channelId} was never opened`)),
        }),
      );
    });

  return {
    attach(channelId, endpoint) {
      if (dead) throw new ChannelRefusedError({ reason: "no-byte-channels" });
      if (channels.has(channelId))
        throw new ChannelRefusedError({ reason: "channel-taken" });
      if (channels.size >= MAX_CHANNELS_PER_LINK) {
        throw new ChannelRefusedError({ reason: "too-many-conns" });
      }
      const channel: Channel = {
        endpoint,
        outbound: [],
        queued: 0,
        paused: false,
        nextRead: 0,
        reads: new Map(),
        nextSeq: 0,
        early: new Map(),
        sentEnd: false,
        readEnd: false,
        receivedEnd: false,
        gone: false,
      };
      const handle: ChannelHandle = {
        channelId,
        get open() {
          return !channel.gone;
        },
        write(data) {
          if (channel.gone || channel.sentEnd) return true;
          if (data.byteLength > 0) {
            channel.queued += data.byteLength;
            channel.outbound.push(data);
            serveReads(channelId, channel);
          }
          if (channel.queued > CHANNEL_WINDOW_BYTES) channel.paused = true;
          return !channel.paused;
        },
        end() {
          if (channel.gone || channel.sentEnd) return;
          channel.sentEnd = true;
          serveReads(channelId, channel);
        },
        reset() {
          drop(channelId, channel);
        },
      };
      if (tombstones.delete(channelId)) {
        // Caller reset this id before attach arrived. Return a closed handle
        // and notify onReset.
        channel.gone = true;
        queueMicrotask(() => endpoint.onReset());
        return handle;
      }
      channels.set(channelId, channel);
      const waiter = waiting.get(channelId);
      if (waiter !== undefined) {
        waiting.delete(channelId);
        Deferred.doneUnsafe(waiter, Effect.succeed(channel));
      }
      return handle;
    },

    has: (channelId) => channels.has(channelId),
    size: () => channels.size,

    read: (channelId, seq) =>
      awaitChannel(channelId).pipe(
        Effect.flatMap((channel) =>
          Effect.callback<Uint8Array, Failure>((resume) => {
            if (channel.gone) {
              resume(Effect.fail(refused(`channel ${channelId} was reset`)));
              return;
            }
            const refusal = outOfTurn("read", seq, channel.nextRead);
            if (refusal !== null || channel.reads.has(seq)) {
              resume(Effect.fail(refused(refusal ?? `read ${seq} came twice`)));
              return;
            }
            channel.reads.set(seq, resume);
            serveReads(channelId, channel);
            return Effect.sync(() => {
              if (channel.reads.get(seq) === resume) channel.reads.delete(seq);
            });
          }),
        ),
      ),

    write: (channelId, seq, data) =>
      awaitChannel(channelId).pipe(
        Effect.flatMap((channel) =>
          Effect.callback<void, Failure>((resume) => {
            const deliver = () => {
              if (channel.gone || channel.receivedEnd) {
                resume(Effect.fail(refused(`channel ${channelId} is closed`)));
                return;
              }
              channel.nextSeq = seq + 1;
              channel.endpoint.onData(data, () => resume(Effect.void));
              const next = channel.early.get(channel.nextSeq);
              if (next !== undefined) {
                channel.early.delete(channel.nextSeq);
                next();
              }
            };
            const refusal = outOfTurn("write", seq, channel.nextSeq);
            if (refusal !== null || channel.early.has(seq)) {
              resume(
                Effect.fail(refused(refusal ?? `write ${seq} came twice`)),
              );
            } else if (seq === channel.nextSeq) deliver();
            else channel.early.set(seq, deliver);
          }),
        ),
      ),

    end: (channelId) =>
      awaitChannel(channelId).pipe(
        Effect.flatMap((channel) =>
          Effect.sync(() => {
            if (channel.gone || channel.receivedEnd) return;
            channel.receivedEnd = true;
            channel.endpoint.onEnd();
            maybeComplete(channelId, channel);
          }),
        ),
      ),

    reset: (channelId) =>
      Effect.sync(() => {
        const channel = channels.get(channelId);
        if (channel !== undefined) {
          drop(channelId, channel);
          channel.endpoint.onReset();
          return;
        }
        const waiter = waiting.get(channelId);
        if (waiter !== undefined) {
          waiting.delete(channelId);
          Deferred.doneUnsafe(
            waiter,
            Effect.fail(refused(`channel ${channelId} was reset`)),
          );
        }
        tombstone(channelId);
      }),

    dropAll() {
      for (const [channelId, channel] of channels) {
        drop(channelId, channel);
        channel.endpoint.onReset();
      }
    },

    closeAll() {
      dead = true;
      for (const waiter of waiting.values()) {
        Deferred.doneUnsafe(waiter, Effect.fail(refused("the link is gone")));
      }
      waiting.clear();
      for (const [channelId, channel] of channels) {
        drop(channelId, channel);
        channel.endpoint.onReset();
      }
    },
  };
}
