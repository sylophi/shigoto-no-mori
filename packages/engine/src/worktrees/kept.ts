import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as CloneCheckout from "../CloneCheckout.ts";
import { dirtyRef } from "../Dirty.ts";
import * as Git from "../Git.ts";
import * as Paths from "../Paths.ts";
import { scriptOutputDir } from "../scriptOutput.ts";
import { worktreeIdFromPath } from "../worktreeLayout.ts";
import * as Registry from "../Registry.ts";
import type { RegisteredProject } from "../Registry.ts";
import * as WorktreeData from "../WorktreeData.ts";
import { CaptureNotCarried } from "./documents.ts";

export type Moved = { readonly fromPath: string; readonly toPath: string };

export const makeKept = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const git = yield* Git.Git;
  const registry = yield* Registry.Registry;
  const data = yield* WorktreeData.WorktreeData;
  const cloneCheckout = yield* CloneCheckout.CloneCheckout;
  const fs = yield* FileSystem.FileSystem;
  const { dataDir } = yield* Paths.Paths;

  // Forward earlier move chains past claimed paths before dropping obsolete
  // entries.
  const claimed = (paths: ReadonlyArray<string>) =>
    Effect.andThen(
      sql`UPDATE wt_moves AS r SET to_path = (
          SELECT c.to_path FROM wt_moves AS c
          WHERE c.from_path = r.to_path AND c.moved = 1 AND c.rowid > r.rowid)
        WHERE r.moved = 1 AND r.to_path IN ${sql.in(paths)} AND EXISTS (
          SELECT 1 FROM wt_moves AS c
          WHERE c.from_path = r.to_path AND c.moved = 1 AND c.rowid > r.rowid)`,
      sql`DELETE FROM wt_moves WHERE moved = 1 AND from_path IN ${sql.in(paths)}`,
    );

  // Delete and re-insert so rowid reflects move order.
  const recordMove = (project: RegisteredProject, moved: Moved) =>
    Effect.all([
      claimed([moved.fromPath, moved.toPath]),
      sql`DELETE FROM wt_moves WHERE from_path = ${moved.fromPath}`,
      sql`INSERT INTO wt_moves ${sql.insert({
        from_path: moved.fromPath,
        to_path: moved.toPath,
        project_id: project.id,
        moved: 1,
      })}`,
    ]);

  const placed = Effect.gen(function* () {
    const rows = yield* sql<{ from_path: string; to_path: string }>`
      SELECT from_path, to_path FROM wt_moves WHERE moved = 1
      ORDER BY rowid`.pipe(Effect.orDie);
    const at = new Map<string, string>();
    for (const { from_path, to_path } of rows) {
      for (const [start, now] of at) {
        if (now === from_path) at.set(start, to_path);
      }
      at.set(from_path, to_path);
    }
    return at;
  });

  const movedTo = Effect.fn("Worktrees.movedTo")(function* (fromPath: string) {
    const now = (yield* placed).get(fromPath);
    return Option.fromNullishOr(now === fromPath ? undefined : now);
  });

  const movedIds = Effect.gen(function* () {
    const ids = new Map<string, string>();
    for (const [start, now] of yield* placed) {
      if (now === start) continue;
      const taken = yield* fs
        .exists(start)
        .pipe(Effect.orElseSucceed(() => true));
      if (!taken) ids.set(worktreeIdFromPath(start), worktreeIdFromPath(now));
    }
    return ids as ReadonlyMap<string, string>;
  }).pipe(Effect.withSpan("Worktrees.movedIds"));

  // Drop move chains ending at a deleted worktree so old ids do not redirect to
  // a new checkout at the same path.
  const forgetMovesInto = (worktreeId: string) =>
    Effect.gen(function* () {
      const starts = [...(yield* placed)]
        .filter(([, now]) => worktreeIdFromPath(now) === worktreeId)
        .map(([start]) => start);
      if (starts.length > 0) {
        yield* sql`DELETE FROM wt_moves
          WHERE moved = 1 AND from_path IN ${sql.in(starts)}`;
      }
    });

  const rekeyRows = (
    project: RegisteredProject,
    from: string,
    to: string,
    moved?: Moved,
  ) =>
    sql
      .withTransaction(
        Effect.all([
          registry.moveWorktree(from, to),
          data.move(project.id, from, to),
          cloneCheckout.forget(from),
          moved === undefined ? Effect.void : recordMove(project, moved),
        ]),
      )
      .pipe(
        Effect.orDie,
        Effect.andThen(
          fs
            .rename(
              scriptOutputDir(dataDir, from),
              scriptOutputDir(dataDir, to),
            )
            .pipe(Effect.ignore),
        ),
      );

  const rekeyCapture = (
    project: RegisteredProject,
    from: string,
    to: string,
    expect?: string | null,
  ) =>
    Effect.gen(function* () {
      const capture = yield* git.readRef(project.path, dirtyRef(from));
      if (expect !== undefined && Option.getOrNull(capture) !== expect) {
        return "changed" as const;
      }
      if (Option.isNone(capture)) return "followed" as const;
      const there = yield* git.readRef(project.path, dirtyRef(to));
      // Never overwrite an existing capture at the destination.
      if (Option.isSome(there) && there.value !== capture.value) {
        return "occupied" as const;
      }
      if (Option.isNone(there)) {
        yield* git.updateRef({
          repo: project.path,
          ref: dirtyRef(to),
          commit: capture.value,
          expected: Git.ABSENT_REF,
        });
      }
      yield* git.deleteRef(project.path, dirtyRef(from), capture.value);
      return "followed" as const;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.as(
          Effect.logWarning(
            "A dirty capture's ref didn't follow its move",
            cause,
          ),
          "failed" as const,
        ),
      ),
    );

  const forgetRows = (
    project: RegisteredProject,
    worktreeId: string,
    madeAt: ReadonlyArray<string> = [],
  ) =>
    sql
      .withTransaction(
        Effect.all([
          registry.forgetWorktree(worktreeId),
          data.forget(project.id, worktreeId),
          cloneCheckout.forget(worktreeId),
          forgetMovesInto(worktreeId),
          madeAt.length === 0 ? Effect.void : claimed(madeAt),
        ]),
      )
      .pipe(
        Effect.orDie,
        Effect.andThen(
          fs
            .remove(scriptOutputDir(dataDir, worktreeId), {
              recursive: true,
              force: true,
            })
            .pipe(Effect.ignore),
        ),
      );

  const keptUnder = Effect.fn("Worktrees.keptUnder")(function* (
    project: RegisteredProject,
    worktreeId: string,
  ) {
    const rows = Object.values(yield* registry.keptIds).some((ids) =>
      ids.has(worktreeId),
    );
    const described = (yield* data.kept).some(
      (row) => row.projectId === project.id && row.worktreeId === worktreeId,
    );
    const capture = yield* git.readRef(project.path, dirtyRef(worktreeId));
    return rows || described || Option.isSome(capture);
  });

  return {
    keptUnder,
    movedTo,
    movedIds,
    rekeyRows,
    rekeyCapture,
    forgetRows,
    // back (undo) ignores changed or occupied captures instead of failing.
    rekey: (
      project: RegisteredProject,
      from: string,
      to: string,
      options: {
        readonly expect?: string | null;
        readonly back?: boolean;
        readonly moved?: Moved;
      } = {},
    ) =>
      Effect.andThen(
        rekeyRows(project, from, to, options.moved),
        Effect.flatMap(
          rekeyCapture(project, from, to, options.expect),
          (carried) =>
            carried === "followed" ||
            (options.back === true && carried !== "failed")
              ? Effect.void
              : Effect.fail(
                  new CaptureNotCarried({ from, to, reason: carried }),
                ),
        ),
      ),
    // Bump worktree_marks version manually because a worktree with no marks
    // still needs watchers notified of removal.
    forget: (project: RegisteredProject, worktreeId: string) =>
      forgetRows(project, worktreeId).pipe(
        Effect.andThen(
          sql`UPDATE changes SET version = version + 1 WHERE name = 'worktree_marks'`.pipe(
            Effect.orDie,
          ),
        ),
        Effect.andThen(
          git.deleteRef(project.path, dirtyRef(worktreeId)).pipe(Effect.ignore),
        ),
      ),
  };
});

export type KeptArea = Effect.Success<typeof makeKept>;
