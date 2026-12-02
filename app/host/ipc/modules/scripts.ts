import { lifecycleSlot } from "@shigomori/contracts/schemas";
import { lifecycleCommand } from "@shigomori/contracts/lifecycleScripts";
import { scriptsContract } from "@shigomori/contracts/modules/scripts";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as Stream from "effect/Stream";
import * as Views from "@host/lib/Views";
import { findProjectAndWorktree } from "@host/lib/projects";
import * as EngineConfig from "@shigomori/engine/Config";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import * as Scripts from "@host/lib/Scripts";
import * as OrphanSweep from "@host/lib/scripts/OrphanSweep";
import type { HandlerContext } from "@shared/ipc/transport";
import type { HostServices } from "@host/process/services";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

class UnconfiguredScriptError extends Schema.TaggedError<UnconfiguredScriptError>()(
  "UnconfiguredScriptError",
  { script: Schema.String, project: Schema.String },
) {
  override get message(): string {
    return `No "${this.script}" script configured for ${this.project}`;
  }
}

export const scriptsViews: ViewHandlers<
  typeof scriptsContract,
  Views.Services | Scripts.Scripts
> = {
  watch: () =>
    Views.view(
      "scripts:watch",
      () => Effect.map(Scripts.Scripts, (scripts) => scripts.list()),
      Views.pushed(scriptsContract, "changed"),
    ),
  follow: ({ runId, after }) =>
    Stream.unwrap(
      Effect.map(Scripts.Scripts, (scripts) => scripts.follow(runId, after)),
    ),
};

export const scriptsHandlers = {
  run: ({ projectId, worktreeId, script }) =>
    Effect.gen(function* () {
      const located = yield* findProjectAndWorktree(projectId, worktreeId);
      const [config, context] = yield* Effect.all(
        [
          Effect.flatMap(EngineConfig.Config, (engineConfig) =>
            engineConfig.readProject(
              EngineConfig.projectScope(located.project),
            ),
          ),
          Effect.flatMap(EngineWorktrees.Worktrees, (worktrees) =>
            worktrees.scriptContext(located),
          ),
        ],
        { concurrency: 2 },
      );
      const slot = lifecycleSlot(script);
      const command = lifecycleCommand(slot, config, located.worktree.path);
      if (!command) {
        return yield* new UnconfiguredScriptError({
          script,
          project: located.project.name,
        });
      }
      const runId = yield* (yield* Scripts.Scripts).start({
        command,
        slot,
        context,
      });
      return { runId };
    }),

  cancel: ({ runId }) =>
    Effect.flatMap(Scripts.Scripts, (scripts) =>
      Effect.map(scripts.cancel(runId), (cancelled) => ({ cancelled })),
    ),

  write: ({ runId, data }) =>
    Effect.map(Scripts.Scripts, (scripts) => scripts.write(runId, data)),

  resize: ({ runId, cols, rows }) =>
    Effect.map(Scripts.Scripts, (scripts) => scripts.resize(runId, cols, rows)),

  orphanReport: () =>
    Effect.flatMap(OrphanSweep.OrphanSweep, (sweep) => sweep.takeReport),

  clear: ({ runId }) =>
    Effect.map(Scripts.Scripts, (scripts) => scripts.clear(runId)),
} satisfies EffectHandlers<
  typeof scriptsContract,
  HandlerContext,
  HostServices
>;
