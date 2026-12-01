#!/usr/bin/env bun
// Settings' "Restart to update", pressed from outside the window over the
// loopback, since a signed build takes no debugger. An app on another
// core version refuses the hello.
//   bun scripts/press-restart-to-update.mts <data dir>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { errorMessageOf } from "@shigomori/contracts/errors";
import {
  LOOPBACK_FILE,
  LoopbackFile,
  LoopbackGroup,
} from "@shigomori/contracts/link";
import { CORE_VERSION } from "@shigomori/contracts/protocol";
import {
  flatClient,
  newConnectionId,
  quietProtocol,
} from "@shigomori/engine/rpcClient";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

const dataDir = process.argv[2];
if (dataDir === undefined) {
  console.error("usage: press-restart-to-update.mts <data dir>");
  process.exit(2);
}
const { port, token } = Schema.decodeSync(LoopbackFile)(
  readFileSync(join(dataDir, LOOPBACK_FILE), "utf8"),
);

const press = Effect.gen(function* () {
  const socket = yield* Socket.makeWebSocket(`ws://127.0.0.1:${port}`);
  const client = yield* flatClient(LoopbackGroup, yield* quietProtocol(socket));
  const call = (tag: string, payload: unknown) =>
    client(tag, payload) as Effect.Effect<unknown, unknown>;
  yield* call("link:hello", {
    deviceId: newConnectionId(),
    deviceKind: "desktop",
    connectionId: newConnectionId(),
    appVersion: "press-restart-to-update",
    protocolVersion: CORE_VERSION,
    token,
  });
  return yield* call("updater:install", undefined);
}).pipe(
  Effect.scoped,
  Effect.provide(Socket.layerWebSocketConstructorGlobal),
  Effect.matchCause({
    onSuccess: (answer) => ({ answer: answer ?? null }),
    onFailure: (cause) => ({ failed: errorMessageOf(Cause.squash(cause)) }),
  }),
);

console.log(JSON.stringify(await Effect.runPromise(press)));
