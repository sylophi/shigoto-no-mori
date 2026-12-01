import type { AccountState, Device, TunnelState } from "@colibrii/sdk";
import { callOf, channelOf, payloadOf } from "@shigomori/contracts/contract";
import { accountContract } from "@shigomori/contracts/modules/account";
import { sharingContract } from "@shigomori/contracts/modules/sharing";
import type {
  HubPeerPush,
  HubSocketStatus,
  HubStatus,
} from "@shigomori/contracts/modules/hub";
import { makeHubHandlers, type HubHandlers } from "@shared/hub/bridgeHandlers";
import * as DirectKeeper from "@shared/hub/directKeeper";
import { type DialedDevice, peerLink } from "@shared/remote/deviceLink";
import { decodeWelcome, encodeHello } from "@shared/remote/greeting";
import { log } from "@shared/log";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

const COMMAND_ACCESS_CHANGED = callOf(accountContract, "commandAccessChanged");
const SHARING_CHANGED = callOf(sharingContract, "changed");

export type PeerConnection = DialedDevice & {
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

export type PeerDevice = Pick<Device, "account" | "roster" | "dial" | "wakes">;

export type DirectPlaneDeps = {
  readonly device: PeerDevice;
  readonly localDeviceId: string;
  readonly localAppVersion: string;
  broadcastStatus(status: HubStatus): void;
  broadcastPeerPush(push: HubPeerPush): void;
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
          handlers.setPeerFact(deviceId, "acceptsCommands", accepts.success);
        }
      }
      if (channel === channelOf(SHARING_CHANGED)) {
        const shares = Schema.decodeUnknownResult(payloadOf(SHARING_CHANGED))(
          payload,
        );
        if (Result.isSuccess(shares)) {
          handlers.setPeerFact(deviceId, "sharesData", shares.success);
        }
      }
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
      ...handlers.directPeers(),
      peerCoreOutdated: keeper.coreOutdated(),
      ...(deps.tunnel === undefined ? {} : { tunnel }),
    });
    const notifyStatusChanged = () => deps.broadcastStatus(status());

    const handlers: HubHandlers = yield* makeHubHandlers({
      status,
      connectDirect: connectPeer,
      onDirectChange: notifyStatusChanged,
      onPeerDropped: (deviceId) => keeper.peerDropped(deviceId),
      peerUnavailableReason: (deviceId) => keeper.unavailableReason(deviceId),
    });

    // Registered before keeper's finalizer (LIFO) so peers close after the
    // keeper stops redialing.
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => handlers.closeDirectPeers()),
    );

    const keeper: DirectKeeper.DirectKeeper = yield* DirectKeeper.make({
      dial: (deviceId) => handlers.dialPeer(deviceId),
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
    yield* follow(deps.device.roster, (peers) => {
      const next = peers.map((peer) => peer.deviceId);
      for (const id of next) {
        if (!online.includes(id)) log.info(`[hub] ${id} came online`);
      }
      for (const id of online) {
        if (!next.includes(id)) log.info(`[hub] ${id} went offline`);
      }
      online = next;
      // Multi-connection peers (web clients) never listen for incoming links.
      keeper.reconcile(
        peers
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

    return handlers;
  });
