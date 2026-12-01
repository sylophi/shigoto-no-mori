import { channelOf, isInvoke, isPush } from "@shigomori/contracts/contract";
import { callFailureOf, RemoteCallError } from "@shigomori/contracts/errors";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import type { MessagePortMain, WebContents } from "electron";
import { resolvePush } from "@shared/ipc/push";
import { type Invoke, type Served } from "@shared/ipc/served";
import { ShellGroup } from "@shared/ipc/shell";
import type { HandlerContext } from "@shared/ipc/transport";
import { log } from "@shared/log";
import { portSocket } from "@shared/remote/portSocket";
import {
  decodeMessage,
  frameWords,
  makeServerProtocol,
} from "@shared/remote/rpcServer";
import * as Result from "effect/Result";

export type Push = { readonly channel: string; readonly payload: unknown };

export type ShellRegistrar = Served<HandlerContext> & {
  readonly pushes: PubSub.PubSub<Push>;
};

export class ShellLink extends Context.Service<
  ShellLink,
  {
    readonly attach: (
      port: MessagePortMain,
      webContents: WebContents,
    ) => Effect.Effect<void>;
    readonly pushTo: (
      webContents: WebContents,
      push: Push,
    ) => Effect.Effect<void>;
  }
>()("sm/main/ShellLink") {}

type Connection = {
  readonly socket: Socket.WebSocketLike;
  readonly parser: RpcSerialization.Parser;
  readonly webContents: WebContents | null;
  // Saved so calls still settle while the window is being destroyed.
  readonly windowId: number | null;
  readonly pushes: PubSub.PubSub<Push>;
  readonly closed: AbortController;
};

type MainPort = Pick<MessagePortMain, "postMessage" | "close" | "on" | "start">;

type Group = RpcGroup.RpcGroup<Rpc.AnyWithProps>;

export const makePortServer = (registrar: ShellRegistrar, group: Group) =>
  Effect.gen(function* () {
    const runFork = yield* FiberSet.makeRuntime<never>();
    const connections = new Map<number, Connection>();
    let nextClientId = 0;
    const server = yield* makeServerProtocol({
      client: (clientId) => {
        const connection = connections.get(clientId);
        return connection === undefined
          ? undefined
          : {
              parser: connection.parser,
              send: (encoded) => {
                if (connection.socket.readyState === 1) {
                  connection.socket.send(encoded);
                }
              },
            };
      },
      clientIds: () => new Set(connections.keys()),
    });
    const { protocol } = server;

    type Options = { readonly client: { readonly id: number } };
    const connectionOf = (clientId: number) =>
      Effect.suspend(() => {
        const connection = connections.get(clientId);
        return connection === undefined
          ? Effect.die(new Error("a call came on no window's port"))
          : Effect.succeed(connection);
      });

    const serve =
      (fn: Invoke<HandlerContext>) =>
      (payload: unknown, { client }: Options) =>
        Effect.flatMap(connectionOf(client.id), (connection) =>
          fn(payload, {
            connection: connection.closed.signal,
            ...(connection.windowId === null
              ? {}
              : { windowId: connection.windowId }),
            notifier: (module, key) => (push) => {
              const resolved = resolvePush(module, key, push);
              PubSub.publishUnsafe(connection.pushes, {
                channel: resolved.channel,
                payload: resolved.payload,
              });
            },
          }),
        );

    const push =
      (channel: string) =>
      (_: undefined, { client }: Options) =>
        Stream.unwrap(
          Effect.map(connectionOf(client.id), (connection) =>
            Stream.merge(
              Stream.fromPubSub(registrar.pushes),
              Stream.fromPubSub(connection.pushes),
            ).pipe(
              Stream.filter((entry) => entry.channel === channel),
              Stream.map((entry) => entry.payload),
            ),
          ),
        );

    const handlers: Record<string, unknown> = {};
    for (const call of group.requests.values()) {
      const channel = channelOf(call);
      if (isPush(call)) {
        handlers[channel] = push(channel);
        continue;
      }
      if (!isInvoke(call)) {
        const view = registrar.viewOf(call);
        handlers[channel] =
          view === undefined
            ? () =>
                Stream.fail(
                  new RemoteCallError({
                    text: `No view registered for channel "${channel}"`,
                  }),
                )
            : (payload: unknown) =>
                view(payload).pipe(Stream.mapError(callFailureOf));
        continue;
      }
      const fn = registrar.invokeOf(call);
      handlers[channel] =
        fn === undefined
          ? () =>
              Effect.fail(
                new RemoteCallError({
                  text: `No handler registered for channel "${channel}"`,
                }),
              )
          : serve(fn);
    }

    yield* RpcServer.make(group, {
      spanPrefix: "Shell",
      disableFatalDefects: true,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayer(Effect.succeed(handlers as never)),
          Layer.succeed(RpcServer.Protocol, protocol),
        ),
      ),
      Effect.forkScoped,
    );

    const serveSocket = (clientId: number, connection: Connection) =>
      Effect.gen(function* () {
        const socket = yield* Socket.fromWebSocket(
          Effect.succeed(connection.socket),
        );
        const { pull } = yield* socket.reader;
        while (true) {
          for (const frame of yield* pull) {
            const messages = decodeMessage(frame);
            if (Result.isFailure(messages)) {
              // MessagePort frames stay delimited, so drop the bad message
              // without closing the port.
              log.warn(
                `[shell] dropped an unreadable frame on a ${connection.webContents === null ? "host" : "window"} port (${frameWords(frame, messages.failure)})`,
              );
              continue;
            }
            for (const message of messages.success) {
              yield* server.request(clientId, message);
            }
          }
        }
      }).pipe(
        Effect.scoped,
        Effect.ignore,
        Effect.ensuring(
          Effect.sync(() => {
            connection.closed.abort();
            connections.delete(clientId);
            server.disconnected(clientId);
          }),
        ),
      );

    return {
      attach: (port: MainPort, webContents: WebContents | null) => {
        const closed = new AbortController();
        return Effect.gen(function* () {
          const clientId = nextClientId++;
          const connection: Connection = {
            socket: portSocket({
              // Slice because data is a view into a reused encoder buffer that
              // postMessage would clone whole.
              postMessage: (data) => port.postMessage(data.slice()),
              close: () => port.close(),
              listen: (onMessage, onClose) => {
                port.on("message", (event) => onMessage(event.data));
                port.on("close", onClose);
                port.start();
              },
            }),
            parser: server.parser(),
            webContents,
            windowId: webContents?.id ?? null,
            pushes: yield* PubSub.sliding<Push>(1024),
            closed,
          };
          connections.set(clientId, connection);
          runFork(serveSocket(clientId, connection));
        });
      },
      pushTo: (webContents: WebContents, entry: Push) =>
        Effect.sync(() => {
          for (const connection of connections.values()) {
            if (connection.webContents === webContents) {
              PubSub.publishUnsafe(connection.pushes, entry);
            }
          }
        }),
    };
  });

export const layer = (registrar: ShellRegistrar) =>
  Layer.effect(
    ShellLink,
    Effect.map(makePortServer(registrar, ShellGroup), ShellLink.of),
  );
