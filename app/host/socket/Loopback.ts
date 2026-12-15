import type { IncomingMessage } from "node:http";
import { type WebSocket, WebSocketServer } from "ws";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  CLOSE_TRY_AGAIN,
  LoopbackFile,
  LoopbackGroup,
  loopbackPartialOf,
} from "@shigomori/contracts/link";
import { messageOf } from "@shigomori/engine/errorDocument";
import { mintHexId } from "@host/lib/hexId";
import { log } from "@shared/log";
import { MAX_MESSAGE_BYTES } from "./boundedMessages";
import { makeServer } from "./DeviceLink";

const MAX_CONNECTIONS = 64;
const TERMINATE_GRACE_MS = 1_500;

// ws.close() is advisory and can keep delivering frames, so follow up with
// terminate().
function closeThenTerminate(
  ws: WebSocket,
  code: number,
  reason: string,
  delayMs: number,
): void {
  try {
    ws.close(code, reason);
  } catch {
    // Already closing.
  }
  setTimeout(() => {
    try {
      ws.terminate();
    } catch {
      // Already gone.
    }
  }, delayMs).unref();
}

class LoopbackBindError extends Schema.TaggedError<LoopbackBindError>()(
  "LoopbackBindError",
  { reason: Schema.String },
) {
  override get message(): string {
    return `The loopback listener could not start: ${this.reason}`;
  }
}

export class Loopback extends Context.Service<
  Loopback,
  {
    readonly address: Effect.Effect<{
      readonly port: number;
      readonly token: string;
      readonly shellToken: string;
    }>;
    readonly unpublish: Effect.Effect<void>;
  }
>()("sm/host/Loopback") {}

const make = (options: {
  readonly deviceId: string;
  readonly appVersion: string;
  readonly file: () => string;
  readonly allowedOrigin?: string;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const token = mintHexId();
    const shellToken = mintHexId();
    const wss = new WebSocketServer({
      host: "127.0.0.1",
      port: 0,
      maxPayload: MAX_MESSAGE_BYTES,
      perMessageDeflate: false,
      verifyClient: ({ req }: { req: IncomingMessage }) =>
        req.headers.origin === undefined ||
        req.headers.origin === options.allowedOrigin,
    });
    yield* Effect.callback<void, LoopbackBindError>((resume) => {
      wss.once("error", (error) =>
        resume(
          Effect.fail(new LoopbackBindError({ reason: messageOf(error) })),
        ),
      );
      wss.once("listening", () => resume(Effect.void));
    });
    wss.on("error", (error) => {
      log.warn(`[link] loopback listener error: ${messageOf(error)}`);
    });
    // The listener's close waits on its sockets, so it is registered first and
    // runs after the server below has closed them.
    yield* Effect.addFinalizer(() =>
      Effect.callback<void>((resume) => {
        const grace = setTimeout(() => {
          for (const ws of wss.clients) ws.terminate();
        }, TERMINATE_GRACE_MS);
        wss.close(() => {
          clearTimeout(grace);
          resume(Effect.void);
        });
      }),
    );
    const server = yield* makeServer({
      group: LoopbackGroup,
      tokens: { token, shellToken },
      deviceId: options.deviceId,
      appVersion: options.appVersion,
      isCommandGranted: () => true,
    });
    const runFork = yield* FiberSet.makeRuntime<never>();
    wss.on("connection", (ws) => {
      if (wss.clients.size > MAX_CONNECTIONS) {
        closeThenTerminate(ws, CLOSE_TRY_AGAIN, "over capacity", 50);
        return;
      }
      ws.on("error", (error) => {
        log.warn(`[link] connection error: ${messageOf(error)}`);
      });
      runFork(
        server.accept(ws, {
          from: "loopback",
          cut: (code, reason) => closeThenTerminate(ws, code, reason, 250),
        }),
      );
    });
    const address = wss.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;
    const content = Schema.encodeSync(LoopbackFile)({
      pid: process.pid,
      port,
      token,
      appVersion: options.appVersion,
    });
    // Write to a temp file and rename so CLI readers never see a partial file.
    const publish = Effect.gen(function* () {
      const file = options.file();
      const partial = loopbackPartialOf(file, process.pid);
      yield* fs.writeFileString(partial, content, { mode: 0o600 });
      yield* fs.rename(partial, file);
    }).pipe(Effect.ignore, Effect.withSpan("Loopback.publish"));
    // Only remove if it still matches our token so we do not erase a newer
    // instance's file.
    const unpublish = Effect.gen(function* () {
      const file = options.file();
      const held = yield* fs.readFileString(file);
      if (held === content) yield* fs.remove(file);
    }).pipe(Effect.ignore, Effect.withSpan("Loopback.unpublish"));
    yield* publish;
    yield* Effect.addFinalizer(() => unpublish);
    return Loopback.of({
      address: Effect.succeed({ port, token, shellToken }),
      unpublish,
    });
  });

export const layer = (options: Parameters<typeof make>[0]) =>
  Layer.effect(Loopback, make(options));
