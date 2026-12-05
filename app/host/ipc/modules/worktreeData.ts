import type { worktreeDataContract } from "@shigomori/contracts/modules/worktreeData";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import type * as Engine from "@host/lib/Engine";
import * as Views from "@host/lib/Views";
import { writeDescription } from "@host/lib/sync/worktreeDescription";
import { currentWorktreeId, findProject } from "@host/lib/projects";
import * as WorktreeData from "@shigomori/engine/WorktreeData";

const dataView = (projectId: string, worktreeId: string) =>
  `worktreeData:watch:${projectId}:${worktreeId}`;

// Validate projectId first, and fall back to currentWorktreeId for peers
// holding a pre-move id.
const read = Effect.fnUntraced(function* (
  projectId: string,
  worktreeId: string,
) {
  yield* findProject(projectId);
  const worktreeData = yield* WorktreeData.WorktreeData;
  const data = yield* worktreeData.document(projectId, worktreeId);
  if (data !== null) return data;
  const now = yield* currentWorktreeId(projectId, worktreeId);
  return now === worktreeId
    ? null
    : yield* worktreeData.document(projectId, now);
});

export const worktreeDataViews: ViewHandlers<
  typeof worktreeDataContract,
  Views.Services | Engine.Services
> = {
  watch: ({ projectId, worktreeId }) =>
    Views.view(
      dataView(projectId, worktreeId),
      () => read(projectId, worktreeId),
      Views.wrote("worktree_data"),
    ),
};

export const worktreeDataHandlers = {
  read: ({ projectId, worktreeId }) => read(projectId, worktreeId),

  // Skips worktree-list verification to avoid spawning git on every port save.
  patchPorts: ({ projectId, worktreeId, remove, put }) =>
    Effect.andThen(
      findProject(projectId),
      Effect.flatMap(WorktreeData.WorktreeData, (data) =>
        data.patchPorts(projectId, worktreeId, { remove, put }),
      ),
    ).pipe(Effect.andThen(Views.reread(dataView(projectId, worktreeId)))),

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
  Views.Services | Engine.Services
>;
