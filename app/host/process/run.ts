import { closeSync, openSync, renameSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import * as ColibriiNode from "@colibrii/sdk/node";
import { isTestFlavor } from "@shigomori/engine/flavor";
import { childDefaults } from "@shigomori/engine/processes";
import type { HostFailureSchema } from "@shigomori/contracts/modules/shellCalls";
import type { MigrationProgress } from "@shigomori/contracts/schemas/migration";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { messageOf } from "@shigomori/engine/errorDocument";
import type { HostFacts as Facts } from "@shared/hostFacts";
import { log } from "@shared/log";
import {
  bundledBinaryPath,
  nativefsPath,
} from "@shared/packaging/bundledBinary.mts";
import { CLI_DIST_DIR, cliBinaryName } from "@shared/packaging/cliDist.mts";
import * as Migration from "@shigomori/engine/Migration";
import * as DeviceId from "@host/lib/config/DeviceId";
import * as HostFacts from "@host/lib/HostFacts";
import type * as Shell from "@host/lib/Shell";
import { storeFailureReport } from "@host/lib/storeFailure";
import * as Observability from "@shared/observability";
import { initDataDir } from "@shared/paths";
import * as Graph from "./graph";
import type * as HostRpc from "@host/socket/hostRpc";
import * as Loopback from "@host/socket/Loopback";
import { setHostFacts } from "./facts";
import * as HostLayer from "./layer";
import * as HostNodeServices from "./nodeServices";
import { sessionHandlers } from "./session";

// Rotate past 20 MB in normal builds. Test flavors keep the full trace.
function traceFile(logsPath: string, rotates: boolean): (line: string) => void {
  const path = join(logsPath, "host-trace.log");
  const open = (flags: "a" | "w") => {
    try {
      return openSync(path, flags);
    } catch {
      return null;
    }
  };
  let size = 0;
  try {
    size = statSync(path).size;
  } catch {
    // No file yet.
  }
  let fd = open("a");
  return (line) => {
    if (rotates && size > 20_000_000) {
      if (fd !== null) closeSync(fd);
      let renamed = true;
      try {
        renameSync(path, join(logsPath, "host-trace.old.log"));
      } catch {
        renamed = false;
      }
      // Truncate in place if rename fails so the trace log stays bounded.
      fd = open(renamed ? "a" : "w");
      size = 0;
    }
    if (fd === null) return;
    const bytes = `${line}\n`;
    size += Buffer.byteLength(bytes);
    try {
      writeSync(fd, bytes);
    } catch {
      // A full disk: the span goes unwritten.
    }
  };
}

let hurried = false;
let runtime: { readonly dispose: () => Promise<void> } | null = null;

// Defer disposal so the RPC reply flushes before shutdown.
export function quit(asHurried: boolean, code = 0): void {
  hurried = asHurried;
  setImmediate(() => {
    void (runtime?.dispose() ?? Promise.resolve())
      .catch((error: unknown) => {
        log.error("[quit] a finalizer failed:", error);
      })
      .finally(() => process.exit(code));
  });
}

export async function runHost<E>(root: {
  readonly facts: Facts;
  readonly shell: Layer.Layer<
    Shell.Shell,
    E,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >;
  readonly openSpans: Observability.OpenSpans;
  readonly loopback?: HostRpc.HandlerLayer;
  readonly follows?: Layer.Layer<never, never, Graph.GraphServices>;
  readonly ready: (address: {
    readonly port: number;
    readonly token: string;
    readonly shellToken: string;
    readonly deviceId: string;
  }) => Promise<void>;
  readonly failed: (
    failure: typeof HostFailureSchema.Type,
    migration: MigrationProgress,
  ) => Promise<void>;
}): Promise<void> {
  const { facts } = root;
  setHostFacts(facts);
  const flavor = facts.flavor;
  // Reap any cloudflared left by a crashed host before starting the graph.
  const reaped = Effect.runPromise(
    ColibriiNode.endLeftoverCloudflared(facts.userDataPath),
  );
  const nativefs = nativefsPath(facts);
  await initDataDir(flavor);
  const engine = {
    flavor,
    nativefs,
    sm: bundledBinaryPath(facts, CLI_DIST_DIR, cliBinaryName(flavor)),
  };
  await reaped;
  const migration = await Effect.runPromise(Migration.make);
  const graph = ManagedRuntime.make(
    Graph.layer.pipe(
      Layer.provideMerge(root.follows ?? Layer.empty),
      Layer.provideMerge(
        HostLayer.layer({
          hurried: () => hurried,
          engine,
          migration,
          loopback: Layer.mergeAll(
            sessionHandlers({ quit }),
            root.loopback ?? Layer.empty,
          ),
        }),
      ),
      Layer.provideMerge(
        Layer.mergeAll(Layer.succeed(HostFacts.HostFacts, facts), root.shell),
      ),
      Layer.provideMerge(
        Observability.layer({
          packaged: facts.packaged,
          writeTraceLine: traceFile(facts.logsPath, !isTestFlavor(flavor)),
          openSpans: root.openSpans,
        }),
      ),
      Layer.provideMerge(childDefaults),
      Layer.provideMerge(HostNodeServices.layer),
    ),
  );
  runtime = graph;
  try {
    await graph.context();
  } catch (error) {
    log.error("[host] could not start:", error);
    Graph.failed(messageOf(error));
    const store = await storeFailureReport(error, {
      ...engine,
      version: facts.appVersion,
    });
    // Pass migration state directly because graph startup may have failed
    // before reporting it.
    await root.failed(
      { message: messageOf(error), store },
      await Effect.runPromise(migration.current),
    );
    process.exit(1);
  }
  const address = await Graph.run(
    Effect.flatMap(Loopback.Loopback, (it) => it.address),
  );
  await root.ready({
    ...address,
    deviceId: await Graph.run(DeviceId.current),
  });
}
