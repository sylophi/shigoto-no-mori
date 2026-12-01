import { launchersContract } from "@shigomori/contracts/modules/launchers";
import type { EffectHandlers } from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import type * as Engine from "@host/lib/Engine";
import { findProject, findProjectAndWorktree } from "@host/lib/projects";
import * as Launchers from "@shigomori/engine/Launchers";
import * as Open from "@shigomori/engine/Open";
import { inAppTerminal } from "@host/lib/terminals/inAppTerminal";
import type { Terminals } from "@host/lib/terminals/Terminals";

export const launchersHandlers = {
  detect: () =>
    Effect.flatMap(Launchers.Launchers, (launchers) => launchers.catalog),

  forProject: ({ projectId }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      const { entries, hiddenCount } = yield* (yield* Launchers.Launchers).row(
        project,
      );
      return { entries, hiddenCount };
    }),

  launch: ({ projectId, worktreeId, launcherId }) =>
    inAppTerminal(
      Effect.gen(function* () {
        const located = yield* findProjectAndWorktree(projectId, worktreeId);
        yield* (yield* Open.Open).open(located, launcherId);
      }),
    ),

  openFile: ({ projectId, worktreeId, path }) =>
    inAppTerminal(
      Effect.gen(function* () {
        const located = yield* findProjectAndWorktree(projectId, worktreeId);
        yield* (yield* Open.Open).edit(located, path);
      }),
    ),
} satisfies EffectHandlers<
  typeof launchersContract,
  unknown,
  Engine.Services | Terminals
>;
