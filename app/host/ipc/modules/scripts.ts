import { lifecycleSlot } from "@shigomori/contracts/schemas";
import { lifecycleCommand } from "@shigomori/contracts/lifecycleScripts";
import { scriptsContract } from "@shigomori/contracts/modules/scripts";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as Views from "@host/lib/Views";
import { findProjectAndWorktree } from "@host/lib/projects";
import * as EngineConfig from "@shigomori/engine/Config";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import * as Scripts from "@host/lib/Scripts";
import * as OrphanSweep from "@host/lib/scripts/OrphanSweep";
import type { HandlerContext } from "@shared/ipc/transport";
import { scriptEventNotifier } from "../scriptRun";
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

const listed = Effect.map(Scripts.Scripts, (scripts) => ({
  runs: scripts.list(),
}));

export const scriptsViews: ViewHandlers<
  typeof scriptsContract,
  Views.Services | Scripts.Scripts
> = {
  watch: () =>
    Views.view(
      "scripts:watch",
      () => listed,
      Views.pushed(scriptsContract, "changed"),
    ),
};

export const scriptsHandlers = {
  run: ({ projectId, worktreeId, script }, handlerCtx: HandlerContext) =>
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
        notify: scriptEventNotifier(handlerCtx),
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

  list: () => listed,

  attach: ({ runId }, handlerCtx: HandlerContext) =>
    Effect.map(Scripts.Scripts, (scripts) =>
      scripts.attach(runId, scriptEventNotifier(handlerCtx)),
    ),
} satisfies EffectHandlers<
  typeof scriptsContract,
  HandlerContext,
  HostServices
>;
