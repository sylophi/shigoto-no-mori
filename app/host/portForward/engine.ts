import { createServer, type Socket } from "node:net";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { forwardContract } from "@shigomori/contracts/modules/forward";
import {
  callFailureOf,
  errorCodeOf,
  isForwardConnectFailedError,
} from "@shigomori/contracts/errors";
import {
  portForwardContract,
  type PortForwardSummary,
  type PortForwardWorktree,
} from "@shigomori/contracts/modules/portForward";
import {
  type PeerCalls,
  type PeerChannels,
  PeerReach,
} from "@host/ipc/PeerReach";
import { mintHexId } from "@host/lib/hexId";
import * as HostPushes from "@host/lib/HostPushes";
import { type BridgedConn, bridgeSocket, listenLoopback } from "./bridge";

export type ForwardApi = PeerCalls<typeof forwardContract>;

// Per-device cap across all forwards, kept under the remote peer's
// per-connection limit.
export const MAX_CONNS_PER_DEVICE = 16;

const NO_IPV6_LOOPBACK = new Set<string | undefined>([
  "EADDRNOTAVAIL",
  "EAFNOSUPPORT",
]);

// Coalesces bursts of socket open/close events during page loads.
const CHANGE_WINDOW_MS = 150;

type Forward = {
  forwardId: string;
  deviceId: string;
  remotePort: number;
  localPort: number;
  worktree: PortForwardWorktree | undefined;
  scope: Scope.Closeable;
  conns: Set<BridgedConn>;
  // Subset whose remote end opened, used for connCount.
  opened: Set<BridgedConn>;
  bridge: (socket: Socket) => void;
};

export type PortForwardEngine = Effect.Success<typeof makePortForwardEngine>;

export const makePortForwardEngine = Effect.gen(function* () {
  const reach = yield* PeerReach;
  const engineScope = yield* Effect.scope;
  const pushes = yield* HostPushes.HostPushes;
  // Run connection opens with the engine's services, not the caller's.
  const services = yield* Effect.context<never>();
  const forwards = new Map<string, Forward>();
  const waiting = new Map<Socket, Forward>();
  const changes = yield* Queue.sliding<void>(1);
  const changed = () => void Queue.offerUnsafe(changes, undefined);
  yield* Stream.fromQueue(changes).pipe(
    Stream.groupedWithin(Infinity, CHANGE_WINDOW_MS),
    Stream.runForEach(() =>
      pushes.publish(portForwardContract, "changed", undefined),
    ),
    Effect.forkScoped,
  );

  function findForward(
    deviceId: string,
    remotePort: number,
  ): Forward | undefined {
    for (const forward of forwards.values()) {
      if (forward.deviceId === deviceId && forward.remotePort === remotePort) {
        return forward;
      }
    }
    return undefined;
  }

  function liveConnsTo(deviceId: string): number {
    let count = 0;
    for (const forward of forwards.values()) {
      if (forward.deviceId === deviceId) count += forward.conns.size;
    }
    return count;
  }

  function admitWaiting(deviceId: string): void {
    for (const [socket, forward] of waiting) {
      if (liveConnsTo(deviceId) >= MAX_CONNS_PER_DEVICE) return;
      if (forward.deviceId !== deviceId) continue;
      waiting.delete(socket);
      forward.bridge(socket);
    }
  }

  function reuse(
    forward: Forward,
    worktree: PortForwardWorktree | undefined,
  ): { forwardId: string; localPort: number } {
    if (worktree !== undefined) {
      forward.worktree = worktree;
      changed();
    }
    return { forwardId: forward.forwardId, localPort: forward.localPort };
  }

  // Probe before binding so auth or offline errors fail fast instead of
  // creating a dead listener. Ignore connect-refused because forwards stay
  // active before the server starts.
  const probe = Effect.fnUntraced(function* (
    api: ForwardApi,
    channels: PeerChannels,
    remotePort: number,
  ) {
    const mux = yield* Effect.tryPromise({
      try: () => channels(),
      catch: callFailureOf,
    });
    const channelId = mintHexId();
    yield* Effect.acquireUseRelease(
      Effect.try({
        try: () =>
          mux.attach(channelId, {
            onData: (_data, consumed) => consumed(),
            onEnd: () => {},
            onReset: () => {},
            onWritable: () => {},
          }),
        catch: callFailureOf,
      }),
      () =>
        api
          .open({ port: remotePort, channelId })
          .pipe(Effect.catchIf(isForwardConnectFailedError, () => Effect.void)),
      (handle) => Effect.sync(() => handle.reset()),
    );
  });

  const bindForward = Effect.fnUntraced(function* (
    input: {
      deviceId: string;
      remotePort: number;
      localPort?: number;
      worktree?: PortForwardWorktree;
    },
    existing: Forward | undefined,
    scope: Scope.Closeable,
  ) {
    const api = reach.calls(forwardContract, input.deviceId);
    const channels = reach.channels(input.deviceId);
    yield* probe(api, channels, input.remotePort);
    // allowHalfOpen keeps the remote response flowing after a local client FIN.
    const v4 = createServer({ allowHalfOpen: true });
    const v6 = createServer({ allowHalfOpen: true });
    const localPort = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () => listenLoopback(v4, input.localPort ?? 0),
        catch: callFailureOf,
      }),
      () => Effect.sync(() => v4.close()),
    );
    // Bind ::1 too because browsers try IPv6 localhost first, so a local server
    // on ::1 would shadow the forward. Skip if the host has no IPv6 loopback.
    yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () => listenLoopback(v6, localPort, "::1"),
        catch: callFailureOf,
      }).pipe(
        Effect.catchIf(
          (error) => NO_IPV6_LOOPBACK.has(errorCodeOf(error)),
          () => Effect.void,
        ),
      ),
      () => Effect.sync(() => v6.close()),
    );
    // Re-check after async probe/bind in case a concurrent start won the race.
    const twin = findForward(input.deviceId, input.remotePort);
    if (twin !== undefined && twin !== existing) {
      yield* Scope.close(scope, Exit.void);
      return reuse(twin, input.worktree);
    }
    if (existing !== undefined) yield* stopForward(existing.forwardId);
    if (Predicate.isTagged(engineScope.state, "Closed")) {
      return yield* Effect.interrupt;
    }
    const set = yield* FiberSet.make();
    const run = yield* FiberSet.runtimePromise(set)<never>().pipe(
      Effect.provideContext(services),
    );
    const forward: Forward = {
      forwardId: mintHexId(),
      deviceId: input.deviceId,
      remotePort: input.remotePort,
      localPort,
      worktree: input.worktree ?? existing?.worktree,
      scope,
      conns: new Set(),
      opened: new Set(),
      bridge: (socket) => {
        const conn = bridgeSocket(socket, {
          channels,
          open: (channelId) =>
            run(api.open({ port: forward.remotePort, channelId })),
          onOpened: () => {
            forward.opened.add(conn);
            changed();
          },
          onClosed: () => {
            forward.conns.delete(conn);
            if (forward.opened.delete(conn)) changed();
            admitWaiting(forward.deviceId);
          },
        });
        forward.conns.add(conn);
      },
    };
    const handleConnection = (socket: Socket): void => {
      if (liveConnsTo(forward.deviceId) < MAX_CONNS_PER_DEVICE) {
        forward.bridge(socket);
        return;
      }
      waiting.set(socket, forward);
      // Prevent uncaught error before the trailing close removes the socket
      // from waiting.
      socket.on("error", () => {});
      socket.once("close", () => waiting.delete(socket));
    };
    for (const server of [v4, v6]) {
      server.on("connection", handleConnection);
      // Swallow late listener errors so they cannot crash the process.
      server.on("error", () => {});
    }
    // Registered last so teardown closes listeners and sockets before
    // interrupting open calls.
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        forwards.set(forward.forwardId, forward);
        changed();
      }),
      () =>
        Effect.sync(() => {
          forwards.delete(forward.forwardId);
          v4.close();
          v6.close();
          // Evict queued sockets before closing conns, since conn close admits
          // from waiting.
          for (const [socket, owner] of waiting) {
            if (owner !== forward) continue;
            waiting.delete(socket);
            socket.destroy();
          }
          for (const conn of forward.conns) conn.destroy();
          changed();
        }),
    );
    return { forwardId: forward.forwardId, localPort };
  });

  const startForward = Effect.fn("PortForwards.startForward")(
    function* (input: {
      deviceId: string;
      remotePort: number;
      localPort?: number;
      worktree?: PortForwardWorktree;
    }) {
      // Keep the old listener up until the replacement binds so a failed
      // localPort move is non-destructive.
      const existing = findForward(input.deviceId, input.remotePort);
      if (
        existing !== undefined &&
        (input.localPort === undefined ||
          input.localPort === existing.localPort)
      ) {
        return reuse(existing, input.worktree);
      }
      const scope = yield* Scope.fork(engineScope);
      return yield* bindForward(input, existing, scope).pipe(
        Scope.provide(scope),
        Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
      );
    },
  );

  const stopForward = Effect.fn("PortForwards.stopForward")(function* (
    forwardId: string,
  ) {
    const forward = forwards.get(forwardId);
    if (forward === undefined) return;
    yield* Scope.close(forward.scope, Exit.void);
  });

  function listForwards(): PortForwardSummary[] {
    return [...forwards.values()].map((forward) => ({
      forwardId: forward.forwardId,
      deviceId: forward.deviceId,
      remotePort: forward.remotePort,
      localPort: forward.localPort,
      connCount: forward.opened.size,
      worktree: forward.worktree,
    }));
  }

  const stopForwardsTo = Effect.fn("PortForwards.stopForwardsTo")(function* (
    keep: (deviceId: string) => boolean,
  ) {
    const leaving = [...forwards.values()].filter(
      (forward) => !keep(forward.deviceId),
    );
    yield* Effect.forEach(
      leaving,
      (forward) => stopForward(forward.forwardId),
      {
        discard: true,
      },
    );
  });

  return { startForward, stopForward, listForwards, stopForwardsTo };
});
