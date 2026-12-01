import {
  errorMessageOf,
  LinkRefusedError,
  ModuleOutdatedError,
} from "@shigomori/contracts/errors";
import { CORE_VERSION } from "@shigomori/contracts/protocol";
import type { Link as ColibriiLink } from "@colibrii/sdk";
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Exit from "effect/Exit";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as FiberSet from "effect/FiberSet";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";
import type * as Scope from "effect/Scope";
import type { Link } from "@shared/ipc/transport";
import {
  type LinkChannels,
  LinkGroup,
  LoopbackGroup,
  type OutdatedModules,
  outdatedModules,
  versionsOf,
} from "@shigomori/contracts/link";
import { isInvoke, moduleOf } from "@shigomori/contracts/contract";
import type { PeerWelcome, Welcome } from "@shigomori/contracts/modules/link";
import { createChannelMux } from "./channels";
import {
  type FlatClient,
  flatClient,
  newConnectionId,
  quietProtocol,
} from "@shigomori/engine/rpcClient";
import { linkSocket } from "./linkSocket";
import { rpcLink } from "./rpcTransport";

export class RemoteConnectError extends Data.TaggedError("RemoteConnectError")<{
  readonly message: string;
}> {}

export type OpenClientSocket = (url: string) => Socket.WebSocketLike;

export type DialedDevice = {
  readonly link: Link;
  readonly channels: LinkChannels;
  readonly remoteAppVersion: string;
  readonly outdated: OutdatedModules | undefined;
  readonly dropped: Effect.Effect<void>;
};

type LinkOptions = {
  readonly onPush?: ((channel: string, payload: unknown) => void) | undefined;
  readonly localDeviceId: string;
};

const linkOver = <E>(
  wire: Socket.WebSocketLike,
  options: LinkOptions & {
    readonly group: typeof LinkGroup;
    readonly local: boolean;
    readonly greet: (
      call: (tag: string, payload: unknown) => Effect.Effect<unknown, unknown>,
    ) => Effect.Effect<
      { readonly deviceId: string } & Pick<Welcome, "appVersion" | "versions">,
      E
    >;
  },
) =>
  Effect.gen(function* () {
    const { group } = options;
    const dropped = yield* Deferred.make<void>();
    const socket = yield* Socket.fromWebSocket(Effect.succeed(wire));
    const socketProtocol = yield* quietProtocol(socket, {
      hooks: {
        onConnect: Effect.void,
        onDisconnect: Deferred.succeed(dropped, undefined),
      },
    });
    // Protocol decode errors desync the frame parser, so drop the link and let
    // callers redial.
    const protocol = RpcClient.Protocol.of({
      ...socketProtocol,
      run: (clientId, write) =>
        socketProtocol.run(clientId, (message) =>
          Predicate.isTagged(message, "ClientProtocolError")
            ? Effect.andThen(
                write(message),
                Deferred.succeed(dropped, undefined),
              )
            : write(message),
        ),
    });
    const client = yield* flatClient(group, protocol);
    const call = (tag: string, payload: unknown) =>
      client(tag, payload) as Effect.Effect<unknown, unknown>;
    const runFork = yield* FiberSet.makeRuntime<never>();

    const welcome = yield* options.greet(call);
    const outdated = outdatedModules(versionsOf(group), welcome.versions);
    const link = yield* rpcLink({
      client:
        outdated === undefined
          ? client
          : refusing(client, group, outdated, {
              this: options.localDeviceId,
              peer: welcome.deviceId,
            }),
      group,
      onPush: options.onPush,
      local: options.local,
    });

    // Round-trip barrier so the link is not ready before the server processes
    // push subscriptions.
    yield* call("link:ping", undefined);

    const channels = createChannelMux({
      call: (tag, payload) => Effect.asVoid(call(tag, payload)),
      read: (channelId, seq) =>
        call("link:read", { channelId, seq }) as Effect.Effect<
          Uint8Array,
          unknown
        >,
      fork: (effect) => runFork(effect),
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => channels.closeAll()));

    return {
      link,
      channels,
      remoteAppVersion: welcome.appVersion,
      outdated,
      dropped: Deferred.await(dropped),
    } satisfies DialedDevice;
  });

export const peerLink = (
  link: ColibriiLink,
  welcome: PeerWelcome,
  options: LinkOptions,
): Effect.Effect<DialedDevice, unknown, Scope.Scope> =>
  Effect.flatMap(linkSocket(link), (wire) =>
    linkOver(wire, {
      ...options,
      group: LinkGroup,
      local: false,
      greet: () => Effect.succeed({ ...welcome, deviceId: link.deviceId }),
    }),
  );

export const dialHost = (
  options: LinkOptions & {
    readonly url: string;
    readonly token: string;
    readonly appVersion: string;
    readonly openSocket: OpenClientSocket;
    readonly deadlineMs: number;
  },
): Effect.Effect<DialedDevice, RemoteConnectError, Scope.Scope> => {
  let errorDetail = "";
  const connectError = (message: string) =>
    new RemoteConnectError({
      message: errorDetail === "" ? message : `${message} (${errorDetail})`,
    });

  return Effect.gen(function* () {
    const ws = options.openSocket(options.url);
    ws.addEventListener("error", (event) => {
      const cause = (event as { error?: unknown }).error;
      const detail =
        cause instanceof Error &&
        "code" in cause &&
        typeof cause.code === "string"
          ? cause.code
          : cause instanceof Error
            ? cause.message
            : "";
      if (detail !== "") errorDetail = detail;
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        try {
          ws.close(1000);
        } catch {
          // Already closing.
        }
      }),
    );
    const open = yield* Deferred.make<void>();
    if (ws.readyState === 1) Deferred.doneUnsafe(open, Exit.void);
    else {
      ws.addEventListener("open", () => Deferred.doneUnsafe(open, Exit.void), {
        once: true,
      });
    }
    yield* Deferred.await(open).pipe(
      Effect.timeoutOrElse({
        duration: options.deadlineMs,
        orElse: () => Effect.fail(connectError("the socket did not open")),
      }),
    );
    return yield* linkOver(ws, {
      ...options,
      group: LoopbackGroup,
      local: true,
      greet: (call) =>
        call("link:hello", {
          deviceId: options.localDeviceId,
          deviceKind: "desktop",
          connectionId: newConnectionId(),
          appVersion: options.appVersion,
          protocolVersion: CORE_VERSION,
          token: options.token,
        }).pipe(
          Effect.map((welcome) => welcome as Welcome),
          Effect.mapError((error) =>
            error instanceof LinkRefusedError
              ? connectError("the host refused the token")
              : connectError(`the hello failed: ${errorMessageOf(error)}`),
          ),
        ),
    }).pipe(
      Effect.timeoutOrElse({
        duration: options.deadlineMs,
        orElse: () => Effect.fail(connectError("the host did not answer")),
      }),
    );
  }).pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
      const error = Cause.squash(cause);
      return Effect.fail(
        error instanceof RemoteConnectError
          ? error
          : connectError(`the link failed: ${errorMessageOf(error)}`),
      );
    }),
  );
};

function refusing(
  client: FlatClient,
  group: typeof LinkGroup,
  outdated: OutdatedModules,
  ends: { readonly this: string; readonly peer: string },
): FlatClient {
  const [older, newer] =
    outdated.outdated === "peer"
      ? [ends.peer, ends.this]
      : [ends.this, ends.peer];
  return (tag, payload, options) => {
    const call = group.requests.get(tag);
    if (call === undefined || !outdated.modules.includes(moduleOf(call))) {
      return client(tag, payload, options);
    }
    const refusal = new ModuleOutdatedError({
      module: moduleOf(call),
      older,
      newer,
    });
    return isInvoke(call) ? Effect.fail(refusal) : Stream.fail(refusal);
  };
}
