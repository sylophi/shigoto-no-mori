// The files themselves go at the next start, before anything opens them, so
// nothing is deleted under a running store. Every step reads what is there now,
// so a second run finishes an interrupted one.
import { installingWords } from "@host/lib/Shell";
import type {
  NukeProgress,
  NukeReport,
  Project,
} from "@shigomori/contracts/schemas";
import { messageOf } from "@shigomori/engine/errorDocument";
import { isSameOrInside } from "@shigomori/contracts/projectPaths";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import { EngineChanges } from "./Engine";
import * as Git from "@shigomori/engine/Git";
import { listedProjects } from "./projects";
import * as Worktrees from "./Worktrees";
import { dataDir, home, toAbsolute } from "@shared/paths";

class NukeRefusedError extends Schema.TaggedError<NukeRefusedError>()(
  "NukeRefusedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

type Left = NukeReport["left"][number];

// Null when the data dir can go without the user's files.
export function nukeTrap(
  projects: readonly Project[],
  root: string,
  homeDir: string,
): string | null {
  if (isSameOrInside(homeDir, root)) {
    return (
      `Refusing to nuke: the data folder is ${root}, which holds your ` +
      "home folder. Point SHIGOMORI_DATA_DIR or the data folder elsewhere first."
    );
  }
  const trapped = projects.find((p) =>
    isSameOrInside(toAbsolute(p.path), root),
  );
  if (trapped !== undefined) {
    return (
      `Refusing to nuke: project "${trapped.name}" lives inside ${root}, ` +
      "which would be deleted with it. Move the repository out first."
    );
  }
  return null;
}

export const leftIf = <R>(
  what: string,
  run: Effect.Effect<unknown, unknown, R>,
): Effect.Effect<ReadonlyArray<Left>, never, R> =>
  Effect.map(Effect.exit(run), (exit) =>
    Exit.isFailure(exit)
      ? [{ what, why: messageOf(Cause.squash(exit.cause)) }]
      : [],
  );

export const nukeEverything = Effect.fnUntraced(function* <R, U, P>(options: {
  readonly onProgress: (
    progress: NukeProgress,
  ) => Effect.Effect<void, never, P>;
  readonly killAllScripts: Effect.Effect<void, never, R>;
  readonly closeTerminals: Effect.Effect<void>;
  readonly uninstall: Effect.Effect<ReadonlyArray<Left>, never, U>;
  readonly holdUpdater: Effect.Effect<string | null>;
  readonly home?: string;
}) {
  const { onProgress } = options;
  const projects = yield* listedProjects;
  // Refuse up front, before any script is stopped or worktree removed.
  const trap = nukeTrap(projects, dataDir(), options.home ?? home());
  if (trap !== null) return yield* new NukeRefusedError({ reason: trap });
  // An install restarts the app out of the folder the reset wipes, and a check
  // stages into it.
  const updating = yield* options.holdUpdater;
  if (updating !== null) {
    return yield* new NukeRefusedError({
      reason: `${installingWords(updating)} Reset after the restart.`,
    });
  }
  const left: Left[] = [];

  // Reap first, or processes with cwds inside the worktrees hold their ports
  // with their directories deleted.
  yield* onProgress({ phase: "scripts" });
  yield* options.killAllScripts;
  yield* options.closeTerminals;

  // Listed up front so all are marked delete-inflight for the whole removal.
  const { rows } = yield* (yield* EngineWorktrees.Worktrees).identityList(
    projects,
    { primaryRef: false },
  );
  const perProject = projects.map((project) => ({
    project,
    targets: rows.filter(
      (i) => i.projectId === project.id && !i.isPrimary && !i.isExternal,
    ),
  }));
  const marked = perProject.flatMap(({ targets }) => targets.map((t) => t.id));
  const worktrees = yield* Worktrees.Worktrees;
  yield* Effect.gen(function* () {
    yield* (yield* EngineChanges).hold(
      marked.map((worktreeId) => ({ worktreeId })),
      "remove",
    );
    let removed = 0;
    yield* onProgress({ phase: "worktrees", done: 0, total: marked.length });
    // One at a time within a project: each rewrites the repo's worktree
    // metadata and branch refs.
    yield* Effect.forEach(
      perProject,
      ({ project, targets }) =>
        Effect.gen(function* () {
          for (const target of targets) {
            // A teardown that never ends is a cleanup failure, not a nuke that
            // never finishes.
            const failed = yield* worktrees
              .forceRemove({ projectId: project.id, worktreeId: target.id })
              .pipe(
                Effect.as(null),
                Effect.catch((error) => Effect.succeed(messageOf(error))),
              );
            // One inside the data dir goes with it at the next start.
            if (failed !== null && !isSameOrInside(target.path, dataDir())) {
              left.push({ what: target.path, why: failed });
            }
            removed += 1;
            yield* onProgress({
              phase: "worktrees",
              done: removed,
              total: marked.length,
            });
          }
          yield* Effect.ignore(
            Effect.flatMap(Git.Git, (git) => git.pruneWorktrees(project.path)),
          );
        }),
      { concurrency: "unbounded", discard: true },
    );
  }).pipe(Effect.scoped);

  yield* onProgress({ phase: "hooks" });
  left.push(...(yield* options.uninstall));
  return { left } satisfies NukeReport;
});
