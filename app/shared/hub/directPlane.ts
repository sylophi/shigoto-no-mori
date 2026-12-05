import type { AccountState, Device, TunnelState } from "@colibrii/sdk";
import { callOf, channelOf, payloadOf } from "@shigomori/contracts/contract";
import { accountContract } from "@shigomori/contracts/modules/account";
import { sharingContract } from "@shigomori/contracts/modules/sharing";
import type { OutdatedModules } from "@shigomori/contracts/link";
import {
  errorMessageOf,
  NoDirectConnectionError,
} from "@shigomori/contracts/errors";
import type {
  HubPeerPush,
  HubSocketStatus,
  HubStatus,
} from "@shigomori/contracts/modules/hub";
import type { HubHandlers } from "@shared/hub/bridgeHandlers";
import * as DirectKeeper from "@shared/hub/directKeeper";
import * as SharedSettings from "@shared/hub/sharedSettings";
import { type DialedDevice, peerLink } from "@shared/remote/deviceLink";
import { decodeWelcome, encodeHello } from "@shared/remote/greeting";
import { RemoteDisconnectedError } from "@shared/remote/rpcTransport";
import { log } from "@shared/log";
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

const COMMAND_ACCESS_CHANGED = callOf(accountContract, "commandAccessChanged");
const SHARING_CHANGED = callOf(sharingContract, "changed");

type PeerConnection = DialedDevice & {
  acceptsCommands: boolean;
  sharesData: boolean;
};

class UnreadableWelcomeError extends Data.TaggedError(
  "UnreadableWelcomeError",
)<{ readonly deviceId: string }> {
  override get message(): string {
    return `${this.deviceId} answered a welcome this build can't read`;
  }
}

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

export type PeerDevice = Pick<Device, "account" | "roster" | "dial" | "wakes">;

export type DirectPlaneDeps = {
  readonly device: PeerDevice;
  readonly localDeviceId: string;
  readonly localAppVersion: string;
  broadcastStatus(status: HubStatus): void;
  broadcastPeerPush(push: HubPeerPush): void;
  readonly sharedSettings: SharedSettings.LocalSharedSettings;
  readonly tunnel?: Stream.Stream<TunnelState>;
};

export const BLOCKED = {
  revoked: "this device was removed from the account, sign in again",
  superseded: "another instance of this device took over its connection",
  refused: "the account service no longer takes this device's sign-in",
  "update-required": "the account service needs a newer version of the app",
} as const;

const blocked = (reason: keyof typeof BLOCKED): HubSocketStatus => ({
  phase: "blocked",
  reason,
  message: BLOCKED[reason],
});

const socketOf = (account: AccountState): HubSocketStatus => {
  if (Predicate.isTagged(account, "SignedOut")) {
    return account.removed ? blocked("revoked") : { phase: "stopped" };
  }
  if (Predicate.isTagged(account, "Enrolled")) {
    return { phase: account.connected ? "connected" : "connecting" };
  }
  return blocked(
    account.reason === "credential-rejected" ? "refused" : account.reason,
  );
};

export const make = (
  deps: DirectPlaneDeps,
): Effect.Effect<HubHandlers, never, Scope.Scope> =>
  Effect.gen(function* () {
    let socket: HubSocketStatus = { phase: "stopped" };
    let online: ReadonlyArray<string> = [];
    let tunnel: TunnelState["status"] = "off";

    const onPush = (deviceId: string, channel: string, payload: unknown) => {
      if (channel === channelOf(COMMAND_ACCESS_CHANGED)) {
        const accepts = Schema.decodeUnknownResult(
          payloadOf(COMMAND_ACCESS_CHANGED),
        )(payload);
        if (Result.isSuccess(accepts)) {
          setPeerFact(deviceId, "acceptsCommands", accepts.success);
        }
      }
      if (channel === channelOf(SHARING_CHANGED)) {
        const shares = Schema.decodeUnknownResult(payloadOf(SHARING_CHANGED))(
          payload,
        );
        if (Result.isSuccess(shares)) {
          setPeerFact(deviceId, "sharesData", shares.success);
        }
      }
      sharedSettings.pushed(channel, payload);
      deps.broadcastPeerPush({ deviceId, channel, payload });
    };

    const connectPeer = (deviceId: string) =>
      Effect.gen(function* () {
        const link = yield* deps.device.dial(
          deviceId,
          encodeHello(deps.localAppVersion),
        );
        const welcome = decodeWelcome(link.greeting);
        if (welcome === null) {
          return yield* new UnreadableWelcomeError({ deviceId });
        }
        const dialed = yield* peerLink(link, welcome, {
          localDeviceId: deps.localDeviceId,
          onPush: (channel, payload) => onPush(deviceId, channel, payload),
        });
        return {
          ...dialed,
          acceptsCommands: welcome.acceptsCommands,
          sharesData: welcome.sharesData,
        } satisfies PeerConnection;
      });

    const status = (): HubStatus => ({
      socket,
      onlineDeviceIds: [...online],
      ...directPeers(),
      peerCoreOutdated: keeper.coreOutdated(),
      ...(deps.tunnel === undefined ? {} : { tunnel }),
    });
    const notifyStatusChanged = () => {
      const now = status();
      sharedSettings.statusChanged(now);
      deps.broadcastStatus(now);
    };

    const run = yield* FiberSet.makeRuntime<never>();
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
        notifyStatusChanged();
        if (selfClosed) {
          log.info(`[peers] session to ${deviceId} closed`);
          keeper.peerDropped(deviceId);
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
          const connection = yield* connectPeer(deviceId);
          entry.version = connection.remoteAppVersion;
          entry.outdated = connection.outdated;
          // Preserve pushes received while the handshake was in flight.
          entry.acceptsCommands ??= connection.acceptsCommands;
          entry.sharesData ??= connection.sharesData;
          yield* Deferred.succeed(entry.connection, connection);
          if (peers.get(deviceId) === entry) notifyStatusChanged();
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
          const reason = keeper.unavailableReason(deviceId);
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

    const dialPeer = (deviceId: string) =>
      Effect.suspend(() => Deferred.await(openPeer(deviceId).connection));

    const invokeOnPeer: HubHandlers["invokeOnPeer"] = (
      deviceId,
      channel,
      input,
    ) =>
      Effect.flatMap(requirePeer(deviceId), (peer) =>
        peer.link
          .call(channel, input)
          .pipe(
            Effect.catchCause((cause) =>
              Effect.fail(sessionFailure(deviceId, cause)),
            ),
          ),
      );
    const sharedSettings = yield* SharedSettings.follow(
      deps.sharedSettings,
      invokeOnPeer,
    );

    const directPeers = () => {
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
    };

    const setPeerFact = (
      deviceId: string,
      fact: "acceptsCommands" | "sharesData",
      value: boolean,
    ) => {
      const entry = peers.get(deviceId);
      if (entry === undefined || entry[fact] === value) return;
      entry[fact] = value;
      if (entry.version !== null) notifyStatusChanged();
    };

    const closeDirectPeers = () => {
      for (const [deviceId, entry] of peers) {
        closeDirectPeer(deviceId, entry);
      }
    };

    // Registered before keeper's finalizer (LIFO) so peers close after the
    // keeper stops redialing.
    yield* Effect.addFinalizer(() => Effect.sync(closeDirectPeers));

    const keeper: DirectKeeper.DirectKeeper = yield* DirectKeeper.make({
      dial: dialPeer,
      onCoreOutdatedChange: notifyStatusChanged,
    });

    const follow = <A>(stream: Stream.Stream<A>, apply: (value: A) => void) =>
      stream.pipe(
        Stream.runForEach((value) =>
          Effect.sync(() => {
            apply(value);
            notifyStatusChanged();
          }),
        ),
        Effect.forkScoped,
      );
    yield* follow(deps.device.account, (account) => {
      const next = socketOf(account);
      if (next.phase !== socket.phase) {
        if (next.phase === "blocked") {
          log.warn(`[hub] socket blocked (${next.reason}): ${next.message}`);
        } else {
          log.info(`[hub] socket ${next.phase}`);
        }
      }
      socket = next;
    });
    yield* follow(deps.device.roster, (roster) => {
      const next = roster.map((peer) => peer.deviceId);
      for (const id of next) {
        if (!online.includes(id)) log.info(`[hub] ${id} came online`);
      }
      for (const id of online) {
        if (!next.includes(id)) log.info(`[hub] ${id} went offline`);
      }
      online = next;
      // Multi-connection peers (web clients) never listen for incoming links.
      keeper.reconcile(
        roster
          .filter((peer) => peer.connections === "single")
          .map((peer) => peer.deviceId),
      );
    });
    yield* deps.device.wakes.pipe(
      Stream.runForEach(() => Effect.sync(() => keeper.dialNow())),
      Effect.forkScoped,
    );
    if (deps.tunnel !== undefined) {
      yield* follow(deps.tunnel, (state) => {
        tunnel = state.status;
      });
    }

    return {
      status,
      invokeOnPeer,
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
    } satisfies HubHandlers;
  });
