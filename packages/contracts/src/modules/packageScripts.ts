import * as Schema from "effect/Schema";
import { defineContract, invoke, gatedBy, ungated } from "../contract.ts";
import {
  GetPackageScriptSortPayloadSchema,
  PackageScriptOrderSchema,
  PackageScriptSortModeSchema,
  PackageScriptsResultSchema,
  ProjectScopedPayloadSchema,
  RunPackageScriptPayloadSchema,
  SetPackageScriptLaunchRowPayloadSchema,
  SetPackageScriptOrderPayloadSchema,
  SetPackageScriptSortPayloadSchema,
  VoidSchema,
  WorktreeScopedPayloadSchema,
} from "../schemas/index.ts";

// Its version moves with the scripts module's: a run started here is followed
// there.
export const packageScriptsContract = defineContract(
  "packageScripts",
  { scope: "host", version: 2 },
  invoke(
    "list",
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
    "getSort",
    GetPackageScriptSortPayloadSchema,
    PackageScriptSortModeSchema,
    ungated,
  ),
  invoke(
    "setSort",
    SetPackageScriptSortPayloadSchema,
    VoidSchema,
    gatedBy("changeApp"),
  ),
  invoke(
    "getOrder",
    ProjectScopedPayloadSchema,
    PackageScriptOrderSchema,
    ungated,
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
