import * as Schema from "effect/Schema";
import { defineContract, invoke, view, gatedBy, ungated } from "../contract.ts";
import {
  PackageScriptsResultSchema,
  RunPackageScriptPayloadSchema,
  SetPackageScriptLaunchRowPayloadSchema,
  SetPackageScriptOrderPayloadSchema,
  SetPackageScriptSortPayloadSchema,
  VoidSchema,
  WorktreeScopedPayloadSchema,
} from "../schemas/index.ts";

// Bumped whenever the scripts module is: a run started here is followed there.
export const packageScriptsContract = defineContract(
  "packageScripts",
  { scope: "host", version: 3 },
  view(
    "watch",
    WorktreeScopedPayloadSchema,
    Schema.NullOr(PackageScriptsResultSchema),
    ungated,
  ),
  invoke(
    "run",
    RunPackageScriptPayloadSchema,
    Schema.Struct({ runId: Schema.String }),
    { ...gatedBy("runCommands"), tracksProjectUsage: true },
  ),
  invoke(
    "setSort",
    SetPackageScriptSortPayloadSchema,
    VoidSchema,
    gatedBy("changeApp"),
  ),
  invoke(
    "setOrder",
    SetPackageScriptOrderPayloadSchema,
    VoidSchema,
    gatedBy("changeApp"),
  ),
  invoke(
    "setLaunchRow",
    SetPackageScriptLaunchRowPayloadSchema,
    VoidSchema,
    gatedBy("changeApp"),
  ),
);
