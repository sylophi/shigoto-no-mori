import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { createServer, type Socket } from "node:net";
import {
  isNoDirectConnectionError,
  isModuleOutdatedError,
  isPeerRefusal,
} from "@shigomori/contracts/errors";
import { messageOf } from "@shigomori/engine/errorDocument";
import {
  mirrorContract,
  mirrorHereBlocker,
} from "@shigomori/contracts/modules/mirror";
import { hostKind } from "@shigomori/engine/platform";
import * as HostAccount from "@host/lib/HostAccount";
import * as Sharing from "@host/lib/Sharing";
import * as PeerReach from "@host/ipc/PeerReach";
import { WorktreeIdSchema } from "@shigomori/contracts/schemas";
import { mintHexId } from "@host/lib/hexId";
import { secretsMatch } from "@host/lib/util/secretCompare";
import { MAX_CONNS_PER_DEVICE } from "@host/portForward/engine";
import { MAX_CHANNELS_PER_LINK } from "@shared/remote/link";
import {
  type BridgedConn,
  bridgeSocket,
  listenLoopback,
} from "@host/portForward/bridge";
import { log } from "@shared/log";
import { MirrorLedger } from "./MirrorLedger";

// Passed via env (not argv, which ps exposes). Read by file-sync/engine.go.
export const MIRROR_GATEWAY_TOKEN_ENV = "SM_MIRROR_GATEWAY_TOKEN";

const PrefaceSchema = Schema.fromJsonString(
  Schema.Struct({
    token: Schema.optional(
      Schema.String.pipe(Schema.catchDecoding(() => Effect.succeedSome(""))),
    ),
    deviceId: Schema.NonEmptyString,
    projectId: Schema.NonEmptyString,
    worktreeId: WorktreeIdSchema,
    localWorktreeId: Schema.optional(
      WorktreeIdSchema.pipe(Schema.catchDecoding(() => Effect.succeedNone)),
    ),
  }),
);
const decodePreface = Schema.decodeUnknownResult(PrefaceSchema);
type Preface = typeof PrefaceSchema.Type;

export const ownMirrorHereBlocker = Effect.gen(function* () {
  const account = yield* (yield* HostAccount.HostAccount).current;
  return mirrorHereBlocker(
    {
      acceptsCommands: account.facts?.acceptsCommands === true,
      sharing: yield* (yield* Sharing.Sharing).current,
    },
    hostKind() === "headless",
  );
});

const PREFACE_LIMIT_BYTES = 8 * 1024;
// Shorter than the daemon's 30s connect timeout.
const PREFACE_TIMEOUT_MS = 10_000;
// Leaves room for port forwards within the per-link channel budget.
const MAX_STREAMS = MAX_CHANNELS_PER_LINK - MAX_CONNS_PER_DEVICE;
const BIND_RETRY = "30 seconds";

function readPreface(
  socket: Socket,
): Promise<{ line: string; carried: Buffer }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("preface timed out"));
    }, PREFACE_TIMEOUT_MS);
    timer.unref?.();
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("close", onClose);
      socket.off("error", onClose);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("socket closed before the preface"));
    };
    const onData = (chunk: Buffer) => {
      const newline = chunk.indexOf(0x0a);
      if (newline < 0) {
        chunks.push(chunk);
        size += chunk.length;
        if (size > PREFACE_LIMIT_BYTES) {
          cleanup();
          reject(new Error("preface too long"));
        }
        return;
      }
      chunks.push(chunk.subarray(0, newline));
      cleanup();
      socket.pause();
      resolve({
        line: Buffer.concat(chunks).toString("utf8").trim(),
        carried: chunk.subarray(newline + 1),
      });
    };
    socket.on("data", onData);
    socket.on("close", onClose);
    socket.on("error", onClose);
  });
}

export type MirrorGatewayAddress = {
  readonly address: string;
  readonly token: string;
};

export class MirrorGateway extends Context.Service<
  MirrorGateway,
  {
    readonly listening: Effect.Effect<Option.Option<MirrorGatewayAddress>>;
  }
>()("sm/host/MirrorGateway") {}

const make = Effect.gen(function* () {
  const reach = yield* PeerReach.PeerReach;
  const ledger = yield* MirrorLedger;
  const listening = yield* Ref.make(Option.none<MirrorGatewayAddress>());
  const streams = new Set<BridgedConn>();
  const mirrors = new Set<BridgedConn>();
  const run = yield* FiberSet.makeRuntimePromise<
    HostAccount.HostAccount | Sharing.Sharing
  >();

  yield* Stream.merge(
    (yield* Sharing.Sharing).changes,
    (yield* HostAccount.HostAccount).changes,
  ).pipe(
    Stream.runForEach(() =>
      Effect.gen(function* () {
        if ((yield* ownMirrorHereBlocker) === undefined) return;
        for (const conn of mirrors) conn.destroy();
      }),
    ),
    Effect.forkScoped,
  );

  const handleConnection = (token: string) => (socket: Socket) => {
    // Prevent uncaught error before the trailing close.
    socket.on("error", () => {});
    if (streams.size >= MAX_STREAMS) {
      socket.end("error too many mirror streams\n");
      return;
    }
    readPreface(socket).then(
      ({ line, carried }) => {
        const decoded = decodePreface(line);
        if (Result.isFailure(decoded)) {
          socket.end("error bad preface\n");
          return;
        }
        const preface = decoded.success;
        if (!secretsMatch(preface.token ?? "", token)) {
          log.warn("[mirror] gateway refused a connection with a bad token");
          socket.end("error bad preface\n");
          return;
        }
        // One-shot transfer streams bypass live-mirror switch checks.
        const transfer = ledger.transferInto(
          preface.deviceId,
          preface.worktreeId,
        );
        if (transfer !== undefined) {
          bridge(socket, preface, carried, transfer);
          return;
        }
        void run(ownMirrorHereBlocker).then((refusal) => {
          if (refusal !== undefined) {
            socket.end(`error ${refusal}\n`);
            return;
          }
          mirrors.add(bridge(socket, preface, carried, undefined));
        });
      },
      (error: unknown) => {
        log.warn(`[mirror] gateway: ${messageOf(error)}`);
        socket.destroy();
      },
    );
  };

  const bridge = (
    socket: Socket,
    preface: Preface,
    carried: Buffer,
    transfer: ReturnType<MirrorLedger["Service"]["transferInto"]>,
  ) => {
    const api = reach.calls(mirrorContract, preface.deviceId);
    const conn = bridgeSocket(socket, {
      channels: reach.channels(preface.deviceId),
      open: (channelId) =>
        run(
          api.openStream({
            projectId: preface.projectId,
            worktreeId: preface.worktreeId,
            channelId,
            ...(preface.localWorktreeId === undefined
              ? {}
              : { peerWorktreeId: preface.localWorktreeId }),
            ...(transfer === undefined ? {} : { transfer }),
          }),
        ),
      carried,
      onOpened: () => {
        socket.write("ok\n");
      },
      onOpenFailed: (error) => {
        // Expected peer refusals and offline retries repeat every 15s, so skip
        // warning logs.
        if (
          !isPeerRefusal(error) &&
          !isModuleOutdatedError(error) &&
          !isNoDirectConnectionError(error)
        ) {
          log.warn(
            `[mirror] gateway: opening ${preface.deviceId}/${preface.worktreeId} failed: ${messageOf(error)}`,
          );
        }
        socket.write(`error ${messageOf(error).replace(/\n/g, " ")}\n`);
      },
      onClosed: () => {
        streams.delete(conn);
        mirrors.delete(conn);
      },
    });
    streams.add(conn);
    return conn;
  };

  const bind = Effect.acquireRelease(
    Effect.tryPromise(async () => {
      const token = mintHexId();
      const listener = createServer(
        { allowHalfOpen: true },
        handleConnection(token),
      );
      listener.on("error", () => {});
      const port = await listenLoopback(listener, 0);
      return { listener, address: `127.0.0.1:${port}`, token };
    }),
    ({ listener }) =>
      Effect.gen(function* () {
        yield* Ref.set(listening, Option.none());
        listener.close();
        for (const conn of streams) conn.destroy();
      }),
  ).pipe(
    Effect.flatMap(({ address, token }) =>
      Ref.set(listening, Option.some({ address, token })),
    ),
    Effect.tapError((error) =>
      Effect.logWarning(
        `[mirror] gateway failed to bind, retrying: ${messageOf(error.cause)}`,
      ),
    ),
  );

  // The first bind is part of the layer's start, so the daemon spawns with an
  // address.
  if (Exit.isFailure(yield* Effect.exit(bind))) {
    yield* bind.pipe(
      Effect.retry(Schedule.spaced(BIND_RETRY)),
      Effect.delay(BIND_RETRY),
      Effect.forkScoped,
    );
  }

  return MirrorGateway.of({
    listening: Ref.get(listening),
  });
});

export const layer = Layer.effect(MirrorGateway, make);
