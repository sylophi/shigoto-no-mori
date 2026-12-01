import type { worktreeDataContract } from "@shigomori/contracts/modules/worktreeData";
import type { EffectHandlers } from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import type * as Engine from "@host/lib/Engine";
import { writeDescription } from "@host/lib/sync/worktreeDescription";
import { currentWorktreeId, findProject } from "@host/lib/projects";
import * as WorktreeData from "@shigomori/engine/WorktreeData";

export const worktreeDataHandlers = {
  // Validate projectId first, and fall back to currentWorktreeId for peers
  // holding a pre-move id.
  read: ({ projectId, worktreeId }) =>
    Effect.gen(function* () {
      yield* findProject(projectId);
      const worktreeData = yield* WorktreeData.WorktreeData;
      const data = yield* worktreeData.document(projectId, worktreeId);
      if (data !== null) return data;
      const now = yield* currentWorktreeId(projectId, worktreeId);
      return now === worktreeId
        ? null
        : yield* worktreeData.document(projectId, now);
    }),

  // Skips worktree-list verification to avoid spawning git on every port save.
  patchPorts: ({ projectId, worktreeId, remove, put }) =>
    Effect.andThen(
      findProject(projectId),
      Effect.flatMap(WorktreeData.WorktreeData, (data) =>
        data.patchPorts(projectId, worktreeId, { remove, put }),
      ),
    ).pipe(Effect.asVoid),

  describe: ({ projectId, worktreeId, description }) =>
    Effect.andThen(
      findProject(projectId),
      currentWorktreeId(projectId, worktreeId),
    ).pipe(
      Effect.flatMap((id) =>
        writeDescription({ projectId, worktreeId: id }, description),
      ),
      Effect.asVoid,
    ),
} satisfies EffectHandlers<
  typeof worktreeDataContract,
  unknown,
  Engine.Services
>;
