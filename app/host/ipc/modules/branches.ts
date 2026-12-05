import { branchesContract } from "@shigomori/contracts/modules/branches";
import type { EffectHandlers } from "@shigomori/contracts/types";
import * as Git from "@shigomori/engine/Git";
import * as Effect from "effect/Effect";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as Engine from "@host/lib/Engine";
import { findProject } from "@host/lib/projects";
import * as Views from "@host/lib/Views";
import { branchesView } from "./projects";

const branchesMoved = (projectId: string) =>
  Views.reread(branchesView(projectId));

export const branchesHandlers = {
  create: ({ projectId, name, base }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      yield* (yield* Git.Git).createBranch({ repo: project.path, name, base });
      yield* branchesMoved(projectId);
    }),

  rename: ({ projectId, oldName, newName }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      yield* (yield* Git.Git).renameBranch({
        repo: project.path,
        from: oldName,
        to: newName,
      });
      yield* branchesMoved(projectId);
    }),

  delete: ({ projectId, name, force }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      yield* (yield* Git.Git).deleteBranch({
        repo: project.path,
        name,
        force: force ?? false,
      });
      yield* branchesMoved(projectId);
    }),
} satisfies EffectHandlers<
  typeof branchesContract,
  unknown,
  Views.Services | Engine.Services | ChildProcessSpawner.ChildProcessSpawner
>;
