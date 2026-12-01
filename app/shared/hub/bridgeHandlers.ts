import type { hubContract, HubStatus } from "@shigomori/contracts/modules/hub";
import type { LinkChannels, OutdatedModules } from "@shigomori/contracts/link";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import type { PeerConnection } from "@shared/hub/directPlane";
import * as Deferred from "effect/Deferred";
import * as Exit from "effect/Exit";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import type * as Scope from "effect/Scope";
import * as Cause from "effect/Cause";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import {
  callFailureOf,
  errorMessageOf,
  NoDirectConnectionError,
} from "@shigomori/contracts/errors";
import { RemoteDisconnectedError } from "@shared/remote/rpcTransport";
import { log } from "@shared/log";

type DirectPeerFacts = Pick<
  HubStatus,
  "peerAppVersions" | "peerAcceptsCommands" | "peerSharesData" | "peerOutdated"
>;
type PeerFact = "acceptsCommands" | "sharesData";

const noSession = (deviceId: string, error: unknown) =>
  error instanceof NoDirectConnectionError
    ? error
    : new NoDirectConnectionError({ deviceId, reason: errorMessageOf(error) });

// Interruption means the link scope closed, so treat it as a disconnect.
const sessionFailure = (deviceId: string, cause: Cause.Cause<unknown>) => {
  const error = Cause.hasInterruptsOnly(cause)
    ? new RemoteDisconnectedError()
    : Cause.squash(cause);
  return error instanceof RemoteDisconnectedError
    ? noSession(deviceId, error)
    : error;
};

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

type HubHandlerDeps = {
  status(): HubStatus;
  connectDirect(
    deviceId: string,
  ): Effect.Effect<PeerConnection, unknown, Scope.Scope>;
  onDirectChange: () => void;
  onPeerDropped: (deviceId: string) => void;
  peerUnavailableReason: (deviceId: string) => string | null;
};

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

export const makeHubHandlers = (
  deps: HubHandlerDeps,
): Effect.Effect<HubHandlers, never, Scope.Scope> =>
  Effect.map(FiberSet.makeRuntime<never>(), (run) => hubHandlers(deps, run));

function hubHandlers(
  deps: HubHandlerDeps,
  run: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>,
): HubHandlers {
  type PeerEntry = {
    connection: Deferred.Deferred<PeerConnection, unknown>;
    fiber: Fiber.Fiber<void> | null;
    // Non-null marks an established session.
    version: string | null;
    outdated: OutdatedModules | undefined;
    acceptsCommands: boolean | null;
    sharesData: boolean | null;
  };
  const peers = new Map<string, PeerEntry>();

  function dropPeer(
    deviceId: string,
    entry: PeerEntry,
    selfClosed = false,
  ): void {
    // Guard against a stale close evicting a replacement session.
    if (peers.get(deviceId) !== entry) return;
    peers.delete(deviceId);
    // Notify keeper after delete so its redial sees an empty slot.
    if (entry.version !== null) {
      deps.onDirectChange();
      if (selfClosed) {
        log.info(`[peers] session to ${deviceId} closed`);
        deps.onPeerDropped(deviceId);
      }
    }
  }

  function closeDirectPeer(deviceId: string, entry: PeerEntry): void {
    dropPeer(deviceId, entry);
    if (entry.fiber !== null) run(Fiber.interrupt(entry.fiber));
  }

  function openPeer(deviceId: string): PeerEntry {
    const existing = peers.get(deviceId);
    if (existing !== undefined) return existing;
    const entry: PeerEntry = {
      connection: Deferred.makeUnsafe<PeerConnection, unknown>(),
      fiber: null,
      version: null,
      outdated: undefined,
      acceptsCommands: null,
      sharesData: null,
    };
    peers.set(deviceId, entry);
    entry.fiber = run(
      Effect.gen(function* () {
        const connection = yield* deps.connectDirect(deviceId);
        entry.version = connection.remoteAppVersion;
        entry.outdated = connection.outdated;
        // Preserve pushes received while the handshake was in flight.
        entry.acceptsCommands ??= connection.acceptsCommands;
        entry.sharesData ??= connection.sharesData;
        yield* Deferred.succeed(entry.connection, connection);
        if (peers.get(deviceId) === entry) deps.onDirectChange();
        yield* connection.dropped;
        dropPeer(deviceId, entry, true);
      }).pipe(
        Effect.scoped,
        Effect.onExit((exit) => {
          if (Exit.isSuccess(exit)) return Effect.void;
          if (Cause.hasInterruptsOnly(exit.cause)) {
            return Deferred.fail(
              entry.connection,
              new NoDirectConnectionError({ deviceId, reason: "closed" }),
            );
          }
          // Evict failed dials so the peer can recover once its listener
          // returns.
          return Effect.andThen(
            Deferred.fail(entry.connection, Cause.squash(exit.cause)),
            Effect.sync(() =>
              dropPeer(deviceId, entry, entry.version !== null),
            ),
          );
        }),
        Effect.ignore,
      ),
    );
    return entry;
  }

  const requirePeer = (
    deviceId: string,
  ): Effect.Effect<PeerConnection, NoDirectConnectionError> =>
    Effect.suspend(() => {
      const entry = peers.get(deviceId);
      if (entry === undefined) {
        const reason = deps.peerUnavailableReason(deviceId);
        return Effect.fail(
          new NoDirectConnectionError(
            reason == null ? { deviceId } : { deviceId, reason },
          ),
        );
      }
      return Deferred.await(entry.connection).pipe(
        Effect.mapError((error) => noSession(deviceId, error)),
      );
    });

  return {
    status: () => deps.status(),

    dialPeer: (deviceId) =>
      Effect.suspend(() => Deferred.await(openPeer(deviceId).connection)),

    invokeOnPeer: (deviceId, channel, input) =>
      Effect.flatMap(requirePeer(deviceId), (peer) =>
        peer.link
          .call(channel, input)
          .pipe(
            Effect.catchCause((cause) =>
              Effect.fail(sessionFailure(deviceId, cause)),
            ),
          ),
      ),

    watchPeer: ({ deviceId, channel, input }) =>
      Stream.unwrap(
        Effect.map(requirePeer(deviceId), (peer) =>
          peer.link
            .view(channel, input)
            .pipe(
              Stream.catchCause((cause) =>
                Stream.fail(sessionFailure(deviceId, cause)),
              ),
            ),
        ),
      ),

    peerChannels: (deviceId) =>
      Effect.map(requirePeer(deviceId), (peer) => peer.channels),

    directPeers: () => {
      const peerAppVersions: Record<string, string> = {};
      const peerAcceptsCommands: Record<string, boolean> = {};
      const peerSharesData: Record<string, boolean> = {};
      const peerOutdated: Record<string, OutdatedModules> = {};
      for (const [deviceId, entry] of peers) {
        if (entry.version === null) continue;
        peerAppVersions[deviceId] = entry.version;
        if (entry.outdated !== undefined) {
          peerOutdated[deviceId] = entry.outdated;
        }
        peerAcceptsCommands[deviceId] = entry.acceptsCommands ?? false;
        peerSharesData[deviceId] = entry.sharesData ?? false;
      }
      return {
        peerAppVersions,
        peerAcceptsCommands,
        peerSharesData,
        peerOutdated,
      };
    },

    setPeerFact: (deviceId, fact, value) => {
      const entry = peers.get(deviceId);
      if (entry === undefined || entry[fact] === value) return;
      entry[fact] = value;
      if (entry.version !== null) deps.onDirectChange();
    },

    closeDirectPeers: () => {
      for (const [deviceId, entry] of peers) {
        closeDirectPeer(deviceId, entry);
      }
    },
  };
}
