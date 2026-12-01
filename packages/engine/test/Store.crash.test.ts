// Kills the import before each of a spread of its events (a statement, a
// file removal). The next open of each copy must hold exactly what a whole
// import holds.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "../src/canonicalPath.ts";
import * as NodeServices from "./lib/nodeServices.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { afterAll, it } from "vitest";
import * as Paths from "../src/Paths.ts";
import { nodeStore } from "./lib/nodeStore.ts";
import { homeEnv } from "./lib/platform.ts";

const root = mkdtempSync(join(tmpdir(), "engine-store-crash-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const V2_FILES = [
  "registry.json",
  "state.json",
  "config.json",
  "projects/A/project.json",
  "projects/A/worktrees/aaaaaaaaaaaa.json",
  "projects/B/project.json",
  "file-sync/mirror-history.json",
];

const v2 = join(root, "v2");
const write = (file: string, value: unknown) => {
  mkdirSync(dirname(join(v2, file)), { recursive: true });
  writeFileSync(join(v2, file), JSON.stringify(value));
};
write("registry.json", {
  schemaVersion: 2,
  projects: [
    { id: "A", name: "alpha", path: "/repos/alpha" },
    { id: "B", name: "beta", path: "/repos/beta" },
  ],
  projectOrder: ["/repos/beta", "/repos/alpha"],
  autoPullWorktrees: { aaaaaaaaaaaa: true },
  shelvedWorktrees: { bbbbbbbbbbbb: true },
  deviceId: "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
});
write("state.json", {
  projectUseLog: {
    A: Array.from({ length: 3000 }, (_, i) => 1_700_000_000_000 + i),
  },
  packageScriptSort: { A: "recent" },
});
write("config.json", { doubutsuNames: false, deleteBranchOnRemove: true });
write("projects/A/project.json", { schemaVersion: 1, defaultBranch: "main" });
write("projects/A/worktrees/aaaaaaaaaaaa.json", { title: "the fox" });
write("projects/B/project.json", { schemaVersion: 1, defaultBranch: "trunk" });
write("file-sync/mirror-history.json", {
  events: {
    aaaaaaaaaaaa: [{ at: 1_790_000_000_000, kind: "stopped", detail: "" }],
  },
});

const configured = (dir: string) =>
  ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: { ...homeEnv(dir), SHIGOMORI_DATA_DIR: dir },
    }),
  );

// Leaves out the migrator's table (its times) and the deleted files' record
// (their paths).
const contents = (dir: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      AND name NOT IN ('effect_sql_migrations', 'v2_import') ORDER BY name`;
    const held: Record<string, string[]> = {};
    for (const { name } of tables) {
      held[name] = (yield* sql.unsafe(`SELECT * FROM "${name}"`))
        .map((row) => JSON.stringify(row))
        .toSorted();
    }
    const [imported] = yield* sql<{
      files: string;
    }>`SELECT files FROM v2_import`;
    return {
      held,
      deleted:
        imported === undefined ? [] : Object.keys(JSON.parse(imported.files)),
    };
  }).pipe(
    Effect.provide(
      nodeStore.pipe(
        Layer.provide(Paths.layer("prod")),
        Layer.provide(NodeServices.layer),
        Layer.provide(configured(dir)),
      ),
    ),
    Effect.runPromise,
  );

const openIn = (dir: string, killAt?: number) =>
  new Promise<{
    readonly finished: boolean;
    readonly killedAt: number | undefined;
    readonly events: number;
  }>((resolve) => {
    const child = spawn(
      process.execPath,
      [join(import.meta.dirname, "fixtures", "openStore.ts")],
      {
        env: {
          ...process.env,
          SHIGOMORI_DATA_DIR: dir,
          SHIGOMORI_COUNT_EVENTS: "1",
          ...(killAt === undefined
            ? {}
            : { SHIGOMORI_KILL_AT: String(killAt) }),
        },
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    let said = "";
    child.stdout.on("data", (chunk: Buffer) => {
      said += chunk.toString();
    });
    child.once("close", (code) => {
      const events = /^events (\d+)$/m.exec(said)?.[1];
      const killing = /^killing (\d+)$/m.exec(said)?.[1];
      resolve({
        finished: code === 0,
        killedAt: killing === undefined ? undefined : Number(killing),
        events: Number(events ?? 0),
      });
    });
  });

const copy = (name: string) => {
  const dir = join(root, name);
  cpSync(v2, dir, { recursive: true });
  return dir;
};

it("an import killed anywhere in its run is whole after the next open", async () => {
  const whole = copy("whole");
  const { finished, events } = await openIn(whole);
  assert.ok(finished);
  assert.ok(events > 0, "the whole run counted no events");
  const reference = await contents(whole);
  assert.deepEqual(
    V2_FILES.filter((file) => existsSync(join(whole, file))),
    [],
    "a whole import deletes the files it verified",
  );
  const steps = 40;
  for (let step = 0; step < steps; step++) {
    const dir = copy(`cut-${step}`);
    const killAt = 1 + Math.round((step * (events - 1)) / (steps - 1));
    const cut = await openIn(dir, killAt);
    assert.equal(cut.killedAt, killAt, `not killed at event ${killAt}`);
    const after = await contents(dir);
    assert.deepEqual(after.held, reference.held, `killed at event ${killAt}`);
    const left = V2_FILES.filter((file) => existsSync(join(dir, file)));
    assert.ok(
      left.length === V2_FILES.length ||
        left.every((file) => after.deleted.includes(join(dir, file))),
      `killed at event ${killAt}: ${JSON.stringify({ left, deleted: after.deleted })}`,
    );
    rmSync(dir, { recursive: true, force: true });
  }
}, 300_000);
