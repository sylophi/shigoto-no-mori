// Two devices joined by in-memory links where Colibrii would carry them.
import { randomUUID } from "node:crypto";
import * as Colibrii from "@colibrii/sdk";
import * as DeviceLink from "@host/socket/DeviceLink";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import * as DeviceId from "@host/lib/config/DeviceId";
import * as HostFacts from "@host/lib/HostFacts";
import * as HostPushes from "@host/lib/HostPushes";
import * as Views from "@host/lib/Views";
import * as Sharing from "@host/lib/Sharing";
import type { HubHandlers } from "@shared/hub/bridgeHandlers";
import {
  make as makeDirectPlane,
  type PeerDevice,
} from "@shared/hub/directPlane";
import type { ContractModule } from "@shigomori/contracts/contract";
import { accountContract } from "@shigomori/contracts/modules/account";
import type { HubPeerPush } from "@shigomori/contracts/modules/hub";
import type { EffectHandlers } from "@shigomori/contracts/types";
import * as HostRpc from "@host/socket/hostRpc";
import type { HostServices } from "@host/process/services";
import { hostContext } from "./hostRuntime.mts";
import type { HandlerContext } from "@shared/ipc/transport";
import type * as PeerReach from "@host/ipc/PeerReach";
import { type Track, waitFor } from "./checkKit.mts";

export const DIALER = "dialer";
export const LISTENER = "listener";

type ServedContracts<C extends readonly ContractModule[]> = {
  [I in keyof C]: readonly [
    C[I],
    EffectHandlers<C[I], HandlerContext, HostServices>,
  ];
};

type DirectListener = {
  link: DeviceLink.DeviceLink["Service"];
  fork: (effect: Effect.Effect<void>) => void;
  acceptsCommands(): boolean;
  setAccepts(next: boolean): void;
  sharesData(): boolean;
};

// Either closing closes both.
const linkPair = (greeting: Uint8Array) =>
  Effect.gen(function* () {
    const connectionId = randomUUID();
    const toDialer = yield* Queue.unbounded<Uint8Array, Cause.Done>();
    const toListener = yield* Queue.unbounded<Uint8Array, Cause.Done>();
    const closed = yield* Deferred.make<Colibrii.LinkClosed>();
    const close = Effect.gen(function* () {
      yield* Deferred.succeed(closed, {
        code: 1000,
        cause: "closed",
      } satisfies Colibrii.LinkClosed);
      yield* Queue.end(toDialer);
      yield* Queue.end(toListener);
    });
    const end = (
      deviceId: string,
      role: Colibrii.Link["role"],
      inbound: Queue.Queue<Uint8Array, Cause.Done>,
      outbound: Queue.Queue<Uint8Array, Cause.Done>,
    ): Colibrii.Link => ({
      deviceId,
      connectionId,
      role,
      arrival: "lan",
      greeting,
      send: (message) =>
        Effect.flatMap(Deferred.isDone(closed), (done) =>
          done
            ? Effect.fail(new Colibrii.LinkClosedError())
            : Effect.asVoid(Queue.offer(outbound, message)),
        ),
      messages: Stream.fromQueue(inbound).pipe(Stream.orDie),
      close,
      closed: Deferred.await(closed),
    });
    return {
      dialer: end(LISTENER, "dialer", toDialer, toListener),
      listener: end(DIALER, "listener", toListener, toDialer),
      close,
    };
  });

// Flipping command access pushes it to every connected peer, as the host
// does, so a peer's bridge follows it live.
async function startDirectListener<const C extends readonly ContractModule[]>(
  track: Track,
  contracts: ServedContracts<C>,
  provide: Layer.Layer<never>,
): Promise<DirectListener> {
  let accepts = false;
  const sharing = Effect.runSync(SubscriptionRef.make(true));
  const served = Layer.mergeAll(
    Layer.empty,
    ...contracts.map(([contract, handlers]) =>
      HostRpc.handlers(contract, handlers),
    ),
  );
  const host = await hostContext();
  const runtime = ManagedRuntime.make(
    Layer.provideMerge(
      Layer.unwrap(
        Effect.map(Effect.context<HostServices>(), (services) =>
          DeviceLink.layer({ isCommandGranted: () => accepts }).pipe(
            Layer.provide(served),
            Layer.provide(
              Layer.succeed(HostRpc.HostGraph, Effect.succeed(services)),
            ),
          ),
        ),
      ),
      Layer.mergeAll(
        Layer.succeedContext(host),
        HostPushes.layer,
        Views.layer,
        Layer.succeed(
          DeviceId.DeviceId,
          DeviceId.DeviceId.of({ id: LISTENER }),
        ),
        Layer.succeed(
          HostFacts.HostFacts,
          HostFacts.HostFacts.of({
            packaged: false,
            appPath: "",
            resourcesPath: "",
            appVersion: "2.0.0",
            userDataPath: "",
            logsPath: "",
            rendererOrigin: "",
            flavor: "dev",
          }),
        ),
        Layer.succeed(
          Sharing.Sharing,
          Sharing.Sharing.of({
            current: SubscriptionRef.get(sharing),
            now: () => SubscriptionRef.getUnsafe(sharing),
            changes: SubscriptionRef.changes(sharing),
            set: (on) => SubscriptionRef.set(sharing, on),
          }),
        ),
        Layer.succeed(StoreChanges.StoreChanges, {
          subscribe: Effect.succeed(Stream.never),
          release: Effect.void,
        }),
        provide,
      ),
    ),
  );
  track(() => runtime.dispose());
  const link = await runtime.runPromise(Effect.service(DeviceLink.DeviceLink));
  return {
    link,
    fork: (effect) => void runtime.runFork(effect),
    acceptsCommands: () => accepts,
    setAccepts: (next) => {
      accepts = next;
      runtime.runSync(
        HostPushes.push(accountContract, "commandAccessChanged", next),
      );
    },
    sharesData: () => Effect.runSync(SubscriptionRef.get(sharing)),
  };
}

const dialerDevice = (listener: DirectListener): PeerDevice => ({
  account: Stream.make({
    _tag: "Enrolled",
    deviceId: DIALER,
    accountId: "acct",
    connected: true,
    settled: true,
  } as const),
  roster: Stream.make([
    { deviceId: LISTENER, publicKey: new Uint8Array(), connections: "single" },
  ]),
  dial: (deviceId, appHello) =>
    Effect.gen(function* () {
      const welcome = yield* listener.link
        .admit({
          deviceId: DIALER,
          connectionId: randomUUID(),
          arrival: "lan",
          appHello,
        })
        .pipe(
          Effect.mapError(
            (refusal) =>
              new Colibrii.LinkRefusedError({
                deviceId,
                by: "app",
                reason: refusal.reason,
                ...(refusal.appRefusal === undefined
                  ? {}
                  : { appRefusal: refusal.appRefusal }),
              }),
          ),
        );
      const pair = yield* linkPair(welcome);
      listener.fork(listener.link.serve(pair.listener));
      yield* Effect.addFinalizer(() => pair.close);
      return pair.dialer;
    }),
  wakes: Stream.never,
});

function bridgeTo(
  track: Track,
  listener: DirectListener,
  onPeerPush: (push: HubPeerPush) => void,
): HubHandlers {
  const scope = Scope.makeUnsafe();
  const handlers = Effect.runSync(
    makeDirectPlane({
      device: dialerDevice(listener),
      localDeviceId: DIALER,
      localAppVersion: "1.0.0",
      broadcastStatus: () => {},
      broadcastPeerPush: onPeerPush,
      sharedSettings: { merge: Effect.succeed },
    }).pipe(Scope.provide(scope)),
  );
  track(() => Effect.runPromise(Scope.close(scope, Exit.void)));
  return handlers;
}

type PeerReachDeps = Omit<
  Parameters<typeof PeerReach.make>[0],
  "admissions" | "admits"
>;

export type DirectWire = {
  listener: DirectListener;
  toListener: PeerReachDeps;
};

// The keeper establishes the session eagerly, before any invoke, which is
// the supervised model the transfer checks ride.
export async function bootDirectWire<const C extends readonly ContractModule[]>(
  track: Track,
  opts: { contracts: ServedContracts<C>; provide?: Layer.Layer<never> },
): Promise<DirectWire> {
  const listener = await startDirectListener(
    track,
    opts.contracts,
    opts.provide ?? Layer.empty,
  );
  const pushListeners = new Set<(push: HubPeerPush) => void>();
  const bridge = bridgeTo(track, listener, (push) => {
    for (const hear of pushListeners) hear(push);
  });
  await waitFor(
    () => bridge.status().peerAppVersions[LISTENER] !== undefined,
    "the keeper to establish the direct session to the listener",
  );
  return { listener, toListener: bridgePeerReach(bridge, pushListeners) };
}

// Both devices' handlers run in this process, so the listener's reach into
// its own peer lands here too.
function bridgePeerReach(
  bridge: HubHandlers,
  pushListeners: Set<(push: HubPeerPush) => void>,
): PeerReachDeps {
  return {
    invoke: (_, channel, input) =>
      bridge.invokeOnPeer(LISTENER, channel, input),
    onPush: (_, channel, handler) => {
      const listener = (push: HubPeerPush) => {
        if (push.deviceId === LISTENER && push.channel === channel) {
          handler(push.payload);
        }
      };
      pushListeners.add(listener);
      return () => pushListeners.delete(listener);
    },
    channelsFor: () => () => Effect.runPromise(bridge.peerChannels(LISTENER)),
  };
}
