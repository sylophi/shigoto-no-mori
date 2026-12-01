// One-time migration of v2 worktrees into wt/.
import { WORKTREES_DIR } from "@shigomori/contracts/git/worktreeLayout";
import { listed, plural } from "@shigomori/contracts/words";
import type { WorktreeMoveStep } from "@shigomori/contracts/schemas/migration";
import { errorMessageOf } from "@shigomori/contracts/errors";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import { removeEmptyFolder } from "./entries.ts";
import * as Git from "./Git.ts";
import { externalVolumeRoot } from "@shigomori/contracts/git/worktreeLayout";
import { isSameOrInside } from "@shigomori/contracts/projectPaths";
import * as Migration from "./Migration.ts";
import * as Paths from "./Paths.ts";
import * as Registry from "./Registry.ts";
import { working, type Working } from "./processes.ts";
import * as Worktrees from "./Worktrees.ts";

export type Unmoved = {
  readonly fromPath: string;
  readonly toPath: string;
  readonly projectId: string;
  readonly error: string | null;
};

export class WtFolder extends Context.Service<
  WtFolder,
  {
    readonly drain: Effect.Effect<void>;
    readonly unmoved: Effect.Effect<ReadonlyArray<Unmoved>>;
    readonly retryStuck: Effect.Effect<void>;
    readonly retry: (
      projectId: string,
    ) => Effect.Effect<ReadonlyArray<Unmoved>>;
  }
>()("sm/engine/WtFolder") {}

type Row = {
  readonly from_path: string;
  readonly to_path: string;
  readonly project_id: string;
  readonly error: string | null;
};

const unmovedOf = (row: Row): Unmoved => ({
  fromPath: row.from_path,
  toPath: row.to_path,
  projectId: row.project_id,
  error: row.error,
});

const why = (error: { readonly message: string }) =>
  error instanceof Git.GitCommandError
    ? Git.stderrOf(error).trim() || error.message
    : error.message;

const closeFirst = (inside: ReadonlyArray<Working>) => {
  if (inside.length === 0) return undefined;
  const pids = new Map<string, number[]>();
  for (const { command, pid } of inside) {
    pids.set(command, [...(pids.get(command) ?? []), pid]);
  }
  const named = [...pids].map(
    ([command, of]) => `${command} (${of.join(", ")})`,
  );
  return `close ${listed(named)}, which ${plural(inside.length, "runs", "run")} in it`;
};

const oneLine = (error: string) =>
  (
    error
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "") ?? error
  )
    .replace(/^(fatal|error): /, "")
    .replace(/[;:,.]$/, "");

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* Git.Git;
  const registry = yield* Registry.Registry;
  const worktrees = yield* Worktrees.Worktrees;
  const { dataDir, dataDirName } = yield* Paths.Paths;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const migration = yield* Migration.Migration;

  const failed = (fromPath: string, error: string) =>
    sql`UPDATE wt_moves SET error = ${error}
      WHERE from_path = ${fromPath} AND moved = 0`.pipe(Effect.ignore);

  const moveOne = (
    project: Registry.RegisteredProject,
    fromPath: string,
    running: Result.Result<
      ReadonlyArray<Working>,
      { readonly message: string }
    >,
  ) =>
    Effect.gen(function* () {
      const [row] = yield* sql<Row>`
        SELECT from_path, to_path, project_id, error FROM wt_moves
        WHERE from_path = ${fromPath} AND moved = 0`;
      if (row === undefined) return;
      const known = yield* worktrees.identities(project).pipe(Effect.result);
      if (Result.isFailure(known)) {
        return yield* failed(fromPath, why(known.failure));
      }
      const at = (p: string) =>
        Effect.map(fs.realPath(p).pipe(Effect.orElseSucceed(() => p)), (real) =>
          known.success.find((id) => id.path === p || id.path === real),
        );
      const from = yield* at(row.from_path);
      if (from === undefined) {
        // Already in wt/ without a moving record stays stuck instead of
        // carrying state by path alone.
        if ((yield* at(row.to_path)) !== undefined) {
          return yield* failed(
            fromPath,
            "git lists it in wt/ already, moved before a crash, but what sm kept under its old id wasn't carried",
          );
        }
        // Listed nowhere, it is a stray folder, unless another process is
        // moving it now.
        return yield* sql`DELETE FROM wt_moves
          WHERE from_path = ${fromPath} AND moved = 0
          AND NOT EXISTS (SELECT 1 FROM moving WHERE from_path = ${fromPath})`;
      }
      // Refuse to move if we cannot check running processes.
      const busy = Result.isFailure(running)
        ? running.failure.message
        : closeFirst(
            running.success.filter(({ cwd }) =>
              isSameOrInside(cwd, row.from_path),
            ),
          );
      if (busy !== undefined) return yield* failed(fromPath, busy);
      // Worktrees.move marks the wt_moves row moved inside its carry
      // transaction.
      const outcome = yield* Effect.result(
        worktrees.move({ project, worktree: from }, row.to_path),
      );
      if (
        Result.isFailure(outcome) &&
        !(
          outcome.failure instanceof Worktrees.WorktreeRefused &&
          outcome.failure.reason === "move-in-progress"
        )
      ) {
        yield* failed(fromPath, why(outcome.failure));
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : failed(fromPath, errorMessageOf(Cause.squash(cause))),
      ),
    );

  // Treat a directory containing only .DS_Store as empty.
  const removeEmpty = (dir: string) =>
    Effect.gen(function* () {
      const entries = yield* fs
        .readDirectory(dir)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      if (entries.length === 1 && entries[0] === ".DS_Store") {
        yield* fs.remove(path.join(dir, ".DS_Store")).pipe(Effect.ignore);
      }
      return yield* removeEmptyFolder(spawner, dir);
    });

  const sweepRoots = (rows: ReadonlyArray<{ readonly from_path: string }>) =>
    Effect.gen(function* () {
      const roots = new Set(rows.map((row) => path.dirname(row.from_path)));
      for (const root of roots) {
        const there = yield* fs
          .exists(root)
          .pipe(Effect.orElseSucceed(() => false));
        if (!there || !(yield* removeEmpty(root))) continue;
        const above = path.dirname(root);
        if (path.basename(above) === "worktrees") yield* removeEmpty(above);
      }
    });

  const moveProject = (
    projectId: string,
    again: boolean,
    report?: (fromPath: string, tried: boolean) => Effect.Effect<void>,
  ) =>
    Effect.gen(function* () {
      yield* worktrees.resumeMoves;
      const project = (yield* registry.listed).find(
        ({ id }) => id === projectId,
      );
      const rows = (yield* sql<Row>`
        SELECT from_path, to_path, project_id, error FROM wt_moves
        WHERE project_id = ${projectId} AND moved = 0`).filter(
        (row) => again || row.error === null,
      );
      if (project === undefined || rows.length === 0) return;
      const running = yield* Effect.result(
        working.pipe(
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            spawner,
          ),
        ),
      );
      for (const row of rows) {
        yield* report?.(row.from_path, false) ?? Effect.void;
        yield* moveOne(project, row.from_path, running);
        yield* report?.(row.from_path, true) ?? Effect.void;
      }
      yield* git.run(project.path, ["worktree", "repair"]).pipe(Effect.ignore);
      yield* sweepRoots(rows);
    });

  const unmoved = sql<Row>`
    SELECT from_path, to_path, project_id, error FROM wt_moves
    WHERE moved = 0 ORDER BY from_path`.pipe(
    Effect.map((rows) => rows.map(unmovedOf)),
    Effect.orDie,
  );

  const rootsOf = (projectPath: string) => {
    const name = path.basename(projectPath);
    const volume = externalVolumeRoot(projectPath);
    return [
      [
        path.join(dataDir, "worktrees", name),
        path.join(dataDir, WORKTREES_DIR, name),
      ],
      [
        path.join(projectPath, ".shigomori", "worktrees"),
        path.join(projectPath, ".shigomori", WORKTREES_DIR),
      ],
      ...(volume === undefined
        ? []
        : [
            [
              path.join(volume, dataDirName, "worktrees", name),
              path.join(volume, dataDirName, WORKTREES_DIR, name),
            ],
          ]),
    ] as const;
  };

  // Two projects with the same basename share a v2 managed root, so filter by
  // git's list when readable.
  const v2MovesOf = Effect.fnUntraced(function* (
    project: Registry.ListedProject,
  ) {
    const moves: Array<Omit<Row, "error">> = [];
    for (const [from, to] of rootsOf(project.path)) {
      const children = yield* fs
        .readDirectory(from)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const child of children) {
        // Match git's resolved path spelling used to hash worktree ids.
        const at = path.join(from, child);
        moves.push({
          from_path: yield* fs
            .realPath(at)
            .pipe(Effect.orElseSucceed(() => at)),
          to_path: path.join(to, child),
          project_id: project.id,
        });
      }
    }
    if (moves.length === 0) return { moves, checked: true };
    const known = yield* worktrees.identities(project).pipe(Effect.option);
    if (Option.isNone(known)) return { moves, checked: false };
    const paths = new Set(known.value.map((id) => id.path));
    return {
      moves: moves.filter((move) => paths.has(move.from_path)),
      checked: true,
    };
  });

  // Check outside a write transaction because most startups have no scan
  // pending.
  const scanOwed = sql`SELECT id FROM wt_move_scan LIMIT 1`.pipe(
    Effect.map((rows) => rows.length > 0),
  );
  const scanNow = Effect.gen(function* () {
    const found = yield* Effect.forEach(yield* registry.listed, v2MovesOf);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const { moves, checked } of found) {
          for (const move of moves) {
            yield* checked
              ? sql`INSERT INTO wt_moves ${sql.insert(move)}
                  ON CONFLICT (from_path) DO UPDATE
                  SET project_id = excluded.project_id, error = NULL
                  WHERE wt_moves.moved = 0
                  AND wt_moves.project_id <> excluded.project_id`
              : sql`INSERT INTO wt_moves ${sql.insert(move)}
                  ON CONFLICT DO NOTHING`;
          }
        }
        yield* sql`DELETE FROM wt_move_scan`;
      }),
    );
  });
  const scan = Effect.flatMap(scanOwed, (owed) =>
    owed ? scanNow : Effect.void,
  );

  const outcomeOf = (fromPath: string) =>
    sql<{ moved: number; error: string | null }>`
      SELECT moved, error FROM wt_moves WHERE from_path = ${fromPath}`.pipe(
      Effect.map(([row]) => row),
      Effect.orDie,
    );
  const stuckOf = (fromPath: string, error: string) => ({
    name: path.basename(fromPath),
    reason: oneLine(error),
  });

  const migrationRows = Effect.gen(function* () {
    const roots = new Set<string>();
    for (const project of yield* registry.listed) {
      for (const [from] of rootsOf(project.path)) {
        roots.add(from);
        roots.add(
          yield* fs.realPath(from).pipe(Effect.orElseSucceed(() => from)),
        );
      }
    }
    const rows = yield* sql<Row & { readonly moved: number }>`
      SELECT from_path, to_path, project_id, error, moved FROM wt_moves`;
    return rows.filter((row) => roots.has(path.dirname(row.from_path)));
  });

  const moving = (f: (step: WorktreeMoveStep) => WorktreeMoveStep) =>
    migration.update((current) =>
      current.worktrees === null
        ? current
        : { ...current, worktrees: f(current.worktrees) },
    );

  const report = (fromPath: string, tried: boolean) =>
    Effect.gen(function* () {
      if (!tried) {
        return yield* moving((step) => ({
          ...step,
          current: path.basename(fromPath),
        }));
      }
      const row = yield* outcomeOf(fromPath);
      yield* moving((step) =>
        row === undefined
          ? { ...step, total: step.total - 1 }
          : row.moved === 1
            ? { ...step, moved: step.moved + 1 }
            : {
                ...step,
                stuck: [...step.stuck, stuckOf(fromPath, row.error ?? "")],
              },
      );
    });

  const stopped = (cause: Cause.Cause<unknown>) =>
    Effect.gen(function* () {
      if (Cause.hasInterruptsOnly(cause)) return yield* Effect.interrupt;
      yield* Effect.logWarning("The move into wt/ stopped", cause);
      const reason = { name: "", reason: errorMessageOf(Cause.squash(cause)) };
      yield* migration.update((current) =>
        current.import === null && current.worktrees === null
          ? { ...current, planned: true }
          : {
              planned: true,
              import: current.import,
              worktrees: {
                ...(current.worktrees ?? Migration.WAITING_MOVE),
                state: "stuck",
                current: null,
                stuck: [...(current.worktrees?.stuck ?? []), reason],
              },
            },
      );
    });

  const drain = Effect.gen(function* () {
    yield* worktrees.resumeMoves;
    yield* scan;
    const rows = yield* migrationRows;
    const pending = rows.filter((row) => row.moved === 0 && row.error === null);
    const begun = yield* migration.current;
    if (pending.length > 0 || begun.worktrees !== null) {
      yield* migration.update((current) => ({
        planned: true,
        import: current.import ?? { state: "done" },
        worktrees: {
          state: "running",
          moved: rows.filter((row) => row.moved === 1).length,
          total: rows.length,
          current: null,
          stuck: rows.flatMap((row) =>
            row.error === null ? [] : [stuckOf(row.from_path, row.error)],
          ),
        },
      }));
    } else {
      yield* migration.update((current) => ({ ...current, planned: true }));
    }
    const owed = yield* sql<{ project_id: string }>`
      SELECT DISTINCT project_id FROM wt_moves
      WHERE moved = 0 AND error IS NULL`;
    for (const { project_id } of owed) {
      yield* moveProject(project_id, false, report);
    }
    yield* sweepRoots(rows);
    yield* moving((step) => ({
      ...step,
      state: step.stuck.length > 0 ? "stuck" : "done",
      current: null,
    }));
  }).pipe(Effect.catchCause(stopped), Effect.withSpan("WtFolder.drain"));

  const stepNow = (state: WorktreeMoveStep["state"]) =>
    Effect.gen(function* () {
      const rows = yield* migrationRows;
      const stuck = rows.flatMap((row) =>
        row.moved === 0 && row.error !== null
          ? [stuckOf(row.from_path, row.error)]
          : [],
      );
      yield* moving(() => ({
        state: state === "running" || stuck.length === 0 ? state : "stuck",
        moved: rows.filter((row) => row.moved === 1).length,
        total: rows.length,
        current: null,
        stuck: state === "running" ? [] : stuck,
      }));
    });

  // Serialize retries across multiple open windows.
  const retrying = yield* Semaphore.make(1);
  const retryStuck = retrying
    .withPermit(
      Effect.gen(function* () {
        yield* scan;
        const stuck = (yield* migrationRows).filter((row) => row.moved === 0);
        // Skip transitioning to "running" when empty so open windows do not
        // jump back to the migration page.
        if (stuck.length > 0) yield* stepNow("running");
        for (const projectId of new Set(stuck.map((row) => row.project_id))) {
          yield* moveProject(projectId, true, report);
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("The retry of the move into wt/ failed", cause),
        ),
        Effect.ensuring(stepNow("done").pipe(Effect.catchCause(stopped))),
      ),
    )
    .pipe(Effect.withSpan("WtFolder.retryStuck"));

  const retry = Effect.fn("WtFolder.retry")(function* (projectId: string) {
    yield* moveProject(projectId, true).pipe(Effect.orDie);
    return (yield* unmoved).filter((row) => row.projectId === projectId);
  });

  return WtFolder.of({
    drain,
    unmoved,
    retryStuck,
    retry,
  });
});

export const layer = Layer.effect(WtFolder, make);

export const drained = Layer.effectDiscard(
  Effect.flatMap(Effect.service(WtFolder), (folder) => folder.drain),
);
