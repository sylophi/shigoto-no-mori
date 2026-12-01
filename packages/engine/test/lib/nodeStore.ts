import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "../../src/canonicalPath.ts";
import * as NodeServices from "./nodeServices.ts";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Layer from "effect/Layer";
import { afterEach, beforeEach } from "vitest";
import * as Migration from "../../src/Migration.ts";
import * as Paths from "../../src/Paths.ts";
import * as Store from "../../src/Store.ts";
import { homeEnv } from "./platform.ts";

export const openNode: Store.OpenDatabase = (filename, options) =>
  SqliteClient.make({ filename, ...options });

export const nodeStore = Store.layer(openNode).pipe(
  Layer.provide(Migration.layer),
);

export const freshDataDir = (prefix: string) => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), prefix));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  return () => dir;
};

export const onStoreAt =
  (dataDir: string) =>
  <A, E, R>(service: Layer.Layer<A, E, R>) =>
    service.pipe(
      Layer.provideMerge(nodeStore),
      Layer.provide(Paths.layer("prod")),
      Layer.provide(NodeServices.layer),
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromEnv({
            env: {
              ...homeEnv(dataDir),
              SHIGOMORI_DATA_DIR: dataDir,
            },
          }),
        ),
      ),
    );
