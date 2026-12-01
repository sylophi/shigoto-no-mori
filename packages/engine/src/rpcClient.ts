import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import type * as Stream from "effect/Stream";
import { LINK_MAX_FRAME_BYTES } from "@shigomori/contracts/link";

export type FlatClient = (
  tag: string,
  payload: unknown,
  options?: object,
) => Effect.Effect<unknown, unknown> | Stream.Stream<unknown, unknown>;

// Never gives the link up on its pings: Effect's pinger judges on the wall
// clock, so a sleep would cut links both ends still serve (EFFECT.md,
// section 8). Pings still go, for a far end that times a quiet link out.
export const quietProtocol = (
  socket: Socket.Socket,
  options: {
    readonly pingInterval?: Duration.Input;
    readonly hooks?: RpcClient.ConnectionHooks["Service"];
  } = {},
): Effect.Effect<RpcClient.Protocol["Service"], never, Scope.Scope> =>
  RpcClient.makeProtocolSocket({
    pingInterval: options.pingInterval ?? "1 hour",
    pingTimeout: Duration.infinity,
    retryPolicy: Schedule.recurs(0),
  }).pipe(
    Effect.provideService(Socket.Socket, socket),
    Effect.provide(
      Layer.mergeAll(
        RpcSerialization.layerSchemaBinary({
          maxFrameSize: LINK_MAX_FRAME_BYTES,
        }),
        options.hooks === undefined
          ? Layer.empty
          : Layer.succeed(RpcClient.ConnectionHooks, options.hooks),
      ),
    ),
  );

export const flatClient = (
  group: RpcGroup.Any,
  protocol: RpcClient.Protocol["Service"],
): Effect.Effect<FlatClient, never, Scope.Scope> =>
  // oxlint-disable-next-line shigomori/no-double-cast -- the group's calls are typed only as Rpc.AnyWithProps
  RpcClient.make(group as never, { flatten: true }).pipe(
    Effect.provideService(RpcClient.Protocol, protocol),
  ) as unknown as Effect.Effect<FlatClient, never, Scope.Scope>;

export const newConnectionId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
