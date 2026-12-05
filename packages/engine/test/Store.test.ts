import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "../src/canonicalPath.ts";
import { promisify } from "node:util";
import * as NodeServices from "./lib/nodeServices.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { afterEach, beforeEach, it } from "vitest";
import * as Paths from "../src/Paths.ts";
import * as Store from "../src/Store.ts";
import { JOURNAL, retireStore } from "../src/dataDirMoveJournal.ts";
import { nodeStore } from "./lib/nodeStore.ts";
import { homeEnv } from "./lib/platform.ts";

const execFileP = promisify(execFile);

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "engine-store-"));
});
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

const write = (file: string, value: unknown) => {
  mkdirSync(dirname(join(dataDir, file)), { recursive: true });
  writeFileSync(
    join(dataDir, file),
    typeof value === "string" ? value : JSON.stringify(value),
  );
};

const storeLayer = (dir: string) =>
  nodeStore.pipe(
    Layer.provide(Paths.layer("prod")),
    Layer.provide(NodeServices.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: { ...homeEnv(dir), SHIGOMORI_DATA_DIR: dir },
        }),
      ),
    ),
  );

const query = <A>(
  run: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>,
  dir = dataDir,
) =>
  Effect.gen(function* () {
    return yield* run(yield* SqlClient.SqlClient);
  }).pipe(Effect.provide(storeLayer(dir)), Effect.runPromise);

const rows = (table: string) =>
  query((sql) => sql`SELECT * FROM ${sql(table)} ORDER BY rowid`).then(
    (found) => found.map((row) => ({ ...row })),
  );

// node:sqlite waits for a lock by blocking its thread, so sharing is only
// testable between processes.
it("opens one new store from several processes at once", async () => {
  const opened = await Promise.all(
    [0, 1, 2, 3].map(() =>
      execFileP(
        process.execPath,
        [join(import.meta.dirname, "fixtures", "openStore.ts")],
        { env: { ...process.env, SHIGOMORI_DATA_DIR: dataDir } },
      ),
    ),
  );
  assert.deepEqual(
    opened.map(({ stdout }) => stdout),
    ["0\n", "0\n", "0\n", "0\n"],
  );
});

it("opens a store a data-folder move retired still refusing writes", async () => {
  await query((sql) =>
    Effect.provideService(retireStore, SqlClient.SqlClient, sql),
  );
  const writes = () =>
    query((sql) => sql`UPDATE changes SET version = version + 1`).then(
      () => true,
      () => false,
    );
  assert.equal(await writes(), false);
  write(JOURNAL, {
    from: dataDir,
    to: join(dataDir, "..", "elsewhere"),
    partial: join(dataDir, "..", "elsewhere.partial-x"),
    moved: [],
  });
  assert.equal(await writes(), false);
});

// Without them the store opens with the migration unapplied. Migration 18 is
// taken back first, so this build owes the store one.
it("migrates a store a data-folder move left refusing writes, which refuses still", async () => {
  await query((sql) =>
    Effect.gen(function* () {
      yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id >= 18`;
      yield* Effect.provideService(retireStore, SqlClient.SqlClient, sql);
    }),
  );
  const applied = await query(
    (sql) => sql<{ latest: number }>`
      SELECT max(migration_id) AS latest FROM effect_sql_migrations`,
  );
  assert.equal(applied[0]?.latest, 18);
  assert.equal(
    await query((sql) => sql`UPDATE changes SET version = version + 1`).then(
      () => "written",
      () => "refused",
    ),
    "refused",
  );
});

it("refuses a store a newer version of the app migrated, and writes nothing to it", async () => {
  await query(
    (sql) =>
      sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (999, 'from_a_later_build')`,
  );
  await assert.rejects(
    query(() => Effect.void),
    (error) => {
      assert.ok(error instanceof Store.StoreOpenError);
      assert.match(
        error.message,
        /made by a newer version of the app\. Update the app/,
      );
      return true;
    },
  );
});

// A store started beside them would strand the projects and give the machine
// a new device identity, and 3.22 imports only into a store with no migrations.
it("refuses a 2.x data dir it holds no store for, and starts none beside its files", async () => {
  const registry = JSON.stringify({ projects: [], deviceId: "D3V1C3" });
  write("registry.json", registry);
  await assert.rejects(
    query(() => Effect.void),
    (error) => {
      assert.ok(error instanceof Store.StoreOpenError);
      assert.match(error.message, /still v2's.*Install 3\.22/);
      return true;
    },
  );
  assert.equal(readFileSync(join(dataDir, "registry.json"), "utf8"), registry);
  const database = new DatabaseSync(join(dataDir, "store.db"));
  try {
    assert.deepEqual(
      database.prepare("SELECT name FROM sqlite_master").all(),
      [],
    );
  } finally {
    database.close();
  }
});

it("opens a store beside the 2.x files an import left", async () => {
  await query(() => Effect.void);
  write("registry.json", { projects: [{ id: "A", name: "a", path: "/a" }] });
  assert.deepEqual(await rows("projects"), []);
});
