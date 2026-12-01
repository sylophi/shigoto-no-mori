// Downloads the villager data with the app's own downloader, by default
// into the fake host's gitignored folder. Runs under Bun, which resolves
// the app modules as the bundler does.
//   pnpm villagers:fetch [folder]
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Villagers from "../host/lib/VillagerData.ts";
import { appRoot } from "./lib/appRoot.mts";

const folder = resolve(
  process.argv[2] ?? join(appRoot, "lab", "fake-host", "villager-data"),
);
const runtime = ManagedRuntime.make(
  Villagers.layer({ dir: () => folder }).pipe(
    Layer.provide(NodeServices.layer),
  ),
);
const on = <A,>(
  f: (data: Villagers.VillagerData["Service"]) => Effect.Effect<A>,
) =>
  runtime.runPromise(
    Effect.gen(function* () {
      return yield* f(yield* Villagers.VillagerData);
    }),
  );
const began = Date.now();

let status = await on((data) => data.start);
while (status.kind === "downloading") {
  process.stderr.write(`\r  ${status.done} of ${status.villagers}`);
  // oxlint-disable-next-line no-await-in-loop -- polling the download's progress
  await sleep(500);
  // oxlint-disable-next-line no-await-in-loop -- polling the download's progress
  status = await on((data) => data.status);
}
await runtime.dispose();
process.stderr.write("\n");

const seconds = ((Date.now() - began) / 1000).toFixed(1);
if (status.kind === "ready") {
  process.stderr.write(
    `${status.villagers} villagers in ${folder}, ${seconds}s\n`,
  );
} else {
  process.stderr.write(`${JSON.stringify(status)}\n`);
  process.exitCode = 1;
}
