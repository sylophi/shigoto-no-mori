import * as Schema from "effect/Schema";
import { defineContract, invoke, ungated } from "../contract.ts";
import {
  ProjectScopedPayloadSchema,
  WorktreeDiskUsageSchema,
  WorktreeHygieneSchema,
  WorktreeScopedPayloadSchema,
} from "../schemas/index.ts";

export const hygieneContract = defineContract(
  "hygiene",
  { scope: "host", version: 1 },
  // Fast, all-git: safe to await before the tidy list renders.
  invoke(
    "list",
    ProjectScopedPayloadSchema,
    Schema.Array(WorktreeHygieneSchema),
    ungated,
  ),
  // Slow, per-worktree: one per row, so each size lands independently.
  invoke(
    "diskUsage",
    WorktreeScopedPayloadSchema,
    WorktreeDiskUsageSchema,
    ungated,
  ),
);
