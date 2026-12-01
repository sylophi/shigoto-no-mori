import { packageScriptsContract } from "@shigomori/contracts/modules/packageScripts";
import type { EffectHandlers } from "@shigomori/contracts/types";
import { findProject, findProjectAndWorktree } from "@host/lib/projects";
import * as Scripts from "@host/lib/Scripts";
import type { HandlerContext } from "@shared/ipc/transport";
import type {
  PackageScriptSortMode,
  PackageScriptsDoc,
  ScriptGroup,
} from "@shigomori/contracts/schemas";
import * as EngineScripts from "@shigomori/engine/Scripts";
import { scriptEventNotifier } from "../scriptRun";
import type { HostServices } from "@host/process/services";
import * as Effect from "effect/Effect";

const withScripts = <A, E, R>(
  call: (scripts: EngineScripts.Scripts["Service"]) => Effect.Effect<A, E, R>,
) => Effect.flatMap(EngineScripts.Scripts, call);

export const packageScriptsHandlers = {
  list: ({ projectId, worktreeId }) =>
    Effect.gen(function* () {
      const located = yield* findProjectAndWorktree(projectId, worktreeId);
      const doc = yield* withScripts((scripts) =>
        scripts.list({
          projectId: located.project.id,
          worktreePath: located.worktree.path,
        }),
      ).pipe(
        Effect.catchTag(["NoScripts", "UnreadableScripts"], () =>
          Effect.succeed(null),
        ),
      );
      if (doc === null) return null;
      return {
        scripts: Object.fromEntries(
          doc.scripts.map((script) => [script.name, script.command]),
        ),
        packageManager: doc.packageManager,
        groups: groupByFile(doc.scripts),
        usage: doc.usage,
        launchRow: yield* withScripts((scripts) =>
          scripts.launchRow(located.project.id),
        ),
      };
    }),

  getSort: ({ projectId, knowsManual }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      const { sort } = yield* withScripts((scripts) =>
        scripts.arrangement(project.id),
      );
      const mode = sort as PackageScriptSortMode;
      return mode === "manual" && !knowsManual ? "manifest" : mode;
    }),

  setSort: ({ projectId, mode }) =>
    Effect.flatMap(findProject(projectId), (project) =>
      withScripts((scripts) => scripts.setSort(project.id, mode)),
    ).pipe(Effect.asVoid),

  getOrder: ({ projectId }) =>
    Effect.flatMap(findProject(projectId), (project) =>
      withScripts((scripts) =>
        Effect.map(scripts.arrangement(project.id), ({ order }) => [...order]),
      ),
    ),

  setOrder: ({ projectId, arranged }) =>
    Effect.flatMap(findProject(projectId), (project) =>
      withScripts((scripts) => scripts.arrange(project.id, arranged)),
    ).pipe(Effect.asVoid),

  setLaunchRow: ({ projectId, scriptName, onRow }) =>
    Effect.flatMap(findProject(projectId), (project) =>
      withScripts((scripts) =>
        scripts.setOnLaunchRow(project.id, scriptName, onRow),
      ),
    ).pipe(Effect.asVoid),

  run: ({ projectId, worktreeId, scriptName }, handlerCtx) =>
    Effect.gen(function* () {
      const located = yield* findProjectAndWorktree(projectId, worktreeId);
      const runId = yield* (yield* Scripts.Scripts).startPackage(
        located,
        scriptName,
        scriptEventNotifier(handlerCtx),
      );
      return { runId };
    }),
} satisfies EffectHandlers<
  typeof packageScriptsContract,
  HandlerContext,
  HostServices
>;

function groupByFile(
  scripts: PackageScriptsDoc["scripts"],
): ReadonlyArray<ScriptGroup> {
  // Use Map instead of plain objects so a script named "__proto__" works
  // safely.
  const groups = new Map<string, Map<string, string>>();
  for (const script of scripts) {
    const labels = groups.get(script.file) ?? new Map<string, string>();
    labels.set(script.name, script.label);
    groups.set(script.file, labels);
  }
  return [...groups].map(([file, labels]) => ({
    file,
    labels: Object.fromEntries(labels),
  }));
}
