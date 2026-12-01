// Built once per state of its sources, so the proofs after the first in a
// run skip the build.
import * as Schema from "effect/Schema";
import assert from "node:assert/strict";
import * as NodeServices from "@shared/nodeServices";
import * as Migration from "@shigomori/engine/Migration";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { setSandboxEngine } from "./sandboxEngine.mts";
import {
  ProjectSchema,
  type Project,
} from "@shigomori/contracts/schemas/project";
import type { CliRunner } from "./checkKit.mts";
import {
  binaryPath,
  builtBinary,
} from "../../../packages/cli/test/lib/binary.ts";

export const smBinaryPath = () => binaryPath("prod");

export const builtSm = () => builtBinary("prod");

export async function hostEngine(dataDir: string, nativefs = "nativefs") {
  const { initDataDirAt } = await import("@shared/paths");
  const Engine = await import("@host/lib/Engine");
  initDataDirAt(dataDir);
  process.env["SHIGOMORI_DATA_DIR"] = dataDir;
  const runtime = ManagedRuntime.make(
    Engine.layer({ flavor: "prod", nativefs, sm: "sm" }).pipe(
      Layer.provideMerge(Migration.layer),
      Layer.provideMerge(NodeServices.layer),
    ),
  );
  setSandboxEngine(await runtime.context());
  return {
    close: () => {
      setSandboxEngine(undefined);
      return runtime.dispose();
    },
  };
}

export async function addProject(
  sm: CliRunner["sm"],
  path: string,
): Promise<Project> {
  const { docs } = await sm("projects", "add", "--", path);
  const project = docs.findLast((doc) => typeof doc.id === "string");
  assert.ok(project, `projects add emitted no project for ${path}`);
  return Schema.decodeUnknownSync(ProjectSchema)(project);
}
