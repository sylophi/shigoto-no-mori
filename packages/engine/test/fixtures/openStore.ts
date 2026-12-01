// For the proof that processes can open one store at once, and the crash proof
// (killAt.ts).
import { countEvents } from "./killAt.ts";

countEvents();
const NodeServices = await import("../lib/nodeServices.ts");
const Effect = await import("effect/Effect");
const Layer = await import("effect/Layer");
const SqlClient = await import("effect/sql/SqlClient");
const Paths = await import("../../src/Paths.ts");
const { nodeStore } = await import("../lib/nodeStore.ts");

Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM projects`;
  process.stdout.write(`${row?.n}\n`);
}).pipe(
  Effect.provide(
    nodeStore.pipe(
      Layer.provide(Paths.layer("prod")),
      Layer.provide(NodeServices.layer),
    ),
  ),
  Effect.runPromise,
);
