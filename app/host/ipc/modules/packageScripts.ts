import { packageScriptsContract } from "@shigomori/contracts/modules/packageScripts";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import { gitContract } from "@shigomori/contracts/modules/git";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import { findProject, findProjectAndWorktree } from "@host/lib/projects";
import * as Views from "@host/lib/Views";
import * as Scripts from "@host/lib/Scripts";
import type { HandlerContext } from "@shared/ipc/transport";
import type {
  PackageScriptSortMode,
  PackageScriptsDoc,
  ScriptGroup,
} from "@shigomori/contracts/schemas";
import * as EngineScripts from "@shigomori/engine/Scripts";
import type { HostServices } from "@host/process/services";
import * as Effect from "effect/Effect";

const withScripts = <A, E, R>(
  call: (scripts: EngineScripts.Scripts["Service"]) => Effect.Effect<A, E, R>,
) => Effect.flatMap(EngineScripts.Scripts, call);

const listViews = (projectId: string) => `packageScripts:watch:${projectId}:`;

// Not on a use count: a script that just ran must not reshuffle a list
// someone is reading.
export const packageScriptsViews: ViewHandlers<
  typeof packageScriptsContract,
  HostServices
> = {
  watch: ({ projectId, worktreeId }) =>
    Views.view(
      `${listViews(projectId)}${worktreeId}`,
      () =>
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
            sort: doc.sort as PackageScriptSortMode,
            order: doc.order,
          };
        }),
      Views.either(
        Views.wrote("script_sort", "script_lists"),
        Views.pushed(gitContract, "projectChanged", (moved) => {
          return moved.projectId === projectId;
        }),
        Views.pushed(worktreesContract, "filesChanged", (changed) => {
          return changed.projectId === projectId;
        }),
      ),
    ),
};

const arranging =
  (projectId: string) =>
  <A, E, R>(change: Effect.Effect<A, E, R>) =>
    change.pipe(
      Effect.andThen(Views.reread(listViews(projectId))),
      Effect.asVoid,
    );

export const packageScriptsHandlers = {
  setSort: ({ projectId, mode }) =>
    Effect.flatMap(findProject(projectId), (project) =>
      withScripts((scripts) => scripts.setSort(project.id, mode)),
    ).pipe(arranging(projectId)),

  setOrder: ({ projectId, arranged }) =>
    Effect.flatMap(findProject(projectId), (project) =>
      withScripts((scripts) => scripts.arrange(project.id, arranged)),
    ).pipe(arranging(projectId)),

  setLaunchRow: ({ projectId, scriptName, onRow }) =>
    Effect.flatMap(findProject(projectId), (project) =>
      withScripts((scripts) =>
        scripts.setOnLaunchRow(project.id, scriptName, onRow),
      ),
    ).pipe(arranging(projectId)),

  run: ({ projectId, worktreeId, scriptName }) =>
    Effect.gen(function* () {
      const located = yield* findProjectAndWorktree(projectId, worktreeId);
      const runId = yield* (yield* Scripts.Scripts).startPackage(
        located,
        scriptName,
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
