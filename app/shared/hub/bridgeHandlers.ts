import type { hubContract, HubStatus } from "@shigomori/contracts/modules/hub";
import type { LinkChannels } from "@shigomori/contracts/link";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import {
  callFailureOf,
  NoDirectConnectionError,
} from "@shigomori/contracts/errors";

type DirectPeerFacts = Pick<
  HubStatus,
  "peerAppVersions" | "peerAcceptsCommands" | "peerSharesData" | "peerOutdated"
>;
export type PeerFact = "acceptsCommands" | "sharesData";

// Matches terminal client backlog limit (host/lib/terminals/Terminals.ts).
const RELAY_BACKLOG = 64;

export const servedHub = (hub: () => HubHandlers) => ({
  handlers: {
    status: () =>
      Effect.try({ try: () => hub().status(), catch: callFailureOf }),
    invokePeer: ({ deviceId, channel, input }) => {
      // hubHandlers() throws LayerDownError before the hub is up.
      const bridge = Effect.try({ try: hub, catch: callFailureOf });
      return Effect.flatMap(bridge, (peers) =>
        peers
          .invokeOnPeer(deviceId, channel, input)
          .pipe(Effect.mapError(callFailureOf)),
      );
    },
  } satisfies EffectHandlers<typeof hubContract>,
  views: {
    // Drop lagging windows instead of applying backpressure that stalls the
    // whole RPC link.
    watchPeer: (input) =>
      Stream.callback<unknown, unknown>(
        (queue) =>
          Stream.runForEach(hub().watchPeer(input), (value) =>
            Queue.offerUnsafe(queue, value)
              ? Effect.void
              : Effect.fail(
                  new NoDirectConnectionError({
                    deviceId: input.deviceId,
                    reason: "the window fell behind the peer's view",
                  }),
                ),
          ).pipe(Effect.andThen(Queue.end(queue))),
        { bufferSize: RELAY_BACKLOG },
      ),
  } satisfies ViewHandlers<typeof hubContract, never>,
});

export type HubHandlers = {
  status(): HubStatus;
  // Called only by DirectKeeper so peer sessions stay desired-state driven.
  dialPeer(deviceId: string): Effect.Effect<void, unknown>;
  invokeOnPeer(
    deviceId: string,
    channel: string,
    input: unknown,
  ): Effect.Effect<unknown, unknown>;
  watchPeer(input: {
    deviceId: string;
    channel: string;
    input?: unknown;
  }): Stream.Stream<unknown, unknown>;
  directPeers(): DirectPeerFacts;
  setPeerFact(deviceId: string, fact: PeerFact, value: boolean): void;
  peerChannels(deviceId: string): Effect.Effect<LinkChannels, unknown>;
  closeDirectPeers(): void;
};
