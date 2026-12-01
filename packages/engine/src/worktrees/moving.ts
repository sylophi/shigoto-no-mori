// Moves are journaled in the moving table before git moves the worktree.
// Crashed moves are finished or rolled back by resumeMoves.
import * as Cause from "effect/Cause";
import { UnknownWorktreeError } from "@shigomori/contracts/errors";
import { cleanPath } from "@shigomori/contracts/projectPaths";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Random from "effect/Random";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";
import { findExecutable } from "../executables.ts";
import * as Git from "../Git.ts";
import { releaseHolders } from "../Holders.ts";
import { copyTree } from "../entries.ts";
import { byFamily } from "../platform.ts";
import * as ProcessTable from "../ProcessTable.ts";
import * as Registry from "../Registry.ts";
import type { RegisteredProject } from "../Registry.ts";
import { stagingName, worktreeIdFromPath } from "../worktreeLayout.ts";
import {
  type Located,
  type WorktreeIdentity,
  WorktreeRefused,
} from "./documents.ts";
import type { ListingArea } from "./listing.ts";
import type { CreatingArea } from "./creating.ts";
import type { KeptArea } from "./kept.ts";
import type { RemovingArea } from "./removing.ts";

// git surfaces EXDEV only as the C library error string on stderr.
const crossDevice = () =>
  byFamily({
    posix: "cross-device link",
    windows: "improper link",
  });

type MovingRow = {
  readonly from_path: string;
  readonly to_path: string;
  readonly project_id: string;
  readonly link: string;
  readonly carried: number;
  readonly partial: string | null;
  readonly pid: number;
  readonly started_at: number;
};

export const makeMoving = ({
  listing,
  creating,
  removing,
  kept,
}: {
  readonly listing: ListingArea;
  readonly creating: CreatingArea;
  readonly removing: RemovingArea;
  readonly kept: KeptArea;
}) =>
  Effect.gen(function* () {
    const git = yield* Git.Git;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const processTable = yield* ProcessTable.ProcessTable;
    const sql = yield* SqlClient.SqlClient;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const registry = yield* Registry.Registry;
    const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
    const { deviceFlag, identities, row } = listing;
    const { checkName, occupied, portPoolActive } = creating;
    const { wipe, pruneEmptyParents } = removing;

    // Cache process birth time only once read, so a transient failure retries
    // on the next move.
    let known: { readonly pid: number; readonly started_at: number } | null =
      null;
    const self = Effect.suspend(() =>
      known !== null
        ? Effect.succeed(known)
        : Effect.map(processTable.startedAt(process.pid), (started) => {
            const owner = {
              pid: process.pid,
              started_at: Option.getOrElse(
                started,
                () => ProcessTable.UNKNOWN_BIRTH,
              ),
            };
            if (Option.isSome(started)) known = owner;
            return owner;
          }),
    );
    // Track active moves in memory so a record left by a defect in this process
    // can still be resumed.
    const underWay = new Set<string>();
    const live = (record: MovingRow) =>
      Effect.gen(function* () {
        const owner = yield* self;
        return record.pid === owner.pid &&
          record.started_at === owner.started_at
          ? underWay.has(record.from_path)
          : yield* processTable.stillRunning(record.pid, record.started_at);
      });

    const claimMove = (project: RegisteredProject, from: string, to: string) =>
      Effect.gen(function* () {
        const others = sql<MovingRow>`SELECT * FROM moving
          WHERE from_path IN (${from}, ${to}) OR to_path IN (${from}, ${to})`;
        const claim = sql.withTransaction(
          Effect.gen(function* () {
            // Acquire SQLite write lock before checking for conflicting moves.
            yield* sql`UPDATE moving SET pid = pid WHERE 0`;
            if ((yield* others).length > 0) return false;
            yield* sql`INSERT INTO moving ${sql.insert({
              from_path: from,
              to_path: to,
              project_id: project.id,
              link: yield* linkOf(from),
              partial: null,
              ...(yield* self),
            })}`;
            return true;
          }),
        );
        if (yield* claim.pipe(Effect.orDie)) return;
        for (const held of yield* others.pipe(Effect.orDie)) {
          yield* resumeOne(held);
        }
        if (!(yield* claim.pipe(Effect.orDie))) {
          return yield* new WorktreeRefused({
            reason: "move-in-progress",
            subject: from,
          });
        }
      });

    // Guard by pid and started_at in case another process already took over
    // this record.
    const forgetRecord = (from: string) =>
      Effect.flatMap(
        self,
        (owner) => sql`DELETE FROM moving WHERE from_path = ${from}
          AND pid = ${owner.pid} AND started_at = ${owner.started_at}`,
      ).pipe(Effect.orDie);

    const takeOver = (record: MovingRow) =>
      Effect.gen(function* () {
        const owner = yield* self;
        const taken = yield* sql`UPDATE moving
          SET pid = ${owner.pid}, started_at = ${owner.started_at}
          WHERE from_path = ${record.from_path} AND pid = ${record.pid}
            AND started_at = ${record.started_at}
          RETURNING from_path`;
        return taken.length > 0;
      }).pipe(Effect.orDie);

    // Resolves the worktree admin dir from .git to verify a path still belongs
    // to this move.
    const linkOf = (dir: string, from = dir) =>
      Effect.gen(function* () {
        const text = yield* fs.readFileString(path.join(dir, ".git"));
        const named = text.trim().replace(/^gitdir:\s*/, "");
        return yield* fs.realPath(path.resolve(from, named));
      }).pipe(Effect.orElseSucceed(() => ""));
    const movedOnDisk = (from: string, to: string, link: string) =>
      Effect.gen(function* () {
        const gone = !(yield* fs
          .exists(from)
          .pipe(Effect.orElseSucceed(() => true)));
        return (
          gone &&
          link !== "" &&
          ((yield* holdsLink(to, link)) || (yield* linkOf(to, from)) === link)
        );
      });

    const relinked = (project: RegisteredProject, to: string) =>
      git.run(project.path, ["worktree", "repair", "--", to]).pipe(
        Effect.andThen(listedAt(project, to)),
        Effect.map((found) => found !== undefined),
        Effect.orElseSucceed(() => false),
      );

    // Compares raw .git contents because a copied relative gitdir resolves
    // wrongly before repair.
    const sameGitFile = (copy: string, of: string) =>
      Effect.gen(function* () {
        const read = (dir: string) =>
          fs
            .readFileString(path.join(dir, ".git"))
            .pipe(Effect.orElseSucceed(() => ""));
        const [a, b] = [yield* read(copy), yield* read(of)];
        return a !== "" && a === b;
      });
    const holdsLink = (dir: string, link: string) =>
      Effect.map(linkOf(dir), (found) => link !== "" && found === link);
    // Delete .git last so an interrupted wipe is still identifiable by
    // resumeMoves.
    const wipeLinkLast = (dir: string) =>
      Effect.gen(function* () {
        const entries = yield* fs.readDirectory(dir);
        yield* Effect.forEach(
          entries.filter((entry) => entry !== ".git"),
          (entry) => wipe(path.join(dir, entry)),
          { discard: true },
        );
        yield* wipe(dir);
      });

    const moveAcrossVolumes = (
      project: RegisteredProject,
      from: string,
      to: string,
      restore: <A, E, R>(
        effect: Effect.Effect<A, E, R>,
      ) => Effect.Effect<A, E, R>,
    ) =>
      Effect.gen(function* () {
        const partial = path.join(
          path.dirname(to),
          stagingName(
            path.basename(to),
            "partial",
            (yield* Random.nextInt).toString(36),
          ),
        );
        yield* sql`UPDATE moving SET partial = ${partial}
          WHERE from_path = ${from}`.pipe(Effect.orDie);
        let renamed = false;
        // Repair git back to the source before deleting the copy so an
        // interrupted undo stays recoverable.
        const undo = Effect.suspend(() =>
          wipe(partial).pipe(
            Effect.andThen(
              git
                .run(project.path, ["worktree", "repair", "--", from])
                .pipe(Effect.ignore),
            ),
            Effect.andThen(renamed ? wipeLinkLast(to) : Effect.void),
          ),
        ).pipe(Effect.ignore);
        const cp = (keepTimes: boolean) =>
          copyTree(spawner, from, partial, to, { keepTimes });
        // Retry without preserving times or modes for volumes that reject
        // metadata preservation.
        const copied = yield* restore(
          cp(true).pipe(
            Effect.catch(() => wipe(partial).pipe(Effect.andThen(cp(false)))),
          ),
        ).pipe(
          Effect.onInterrupt(() => undo),
          Effect.result,
        );
        if (Result.isFailure(copied)) {
          yield* undo;
          return yield* new WorktreeRefused({
            reason: "move-copy-failed",
            subject: to,
            cause: copied.failure.cause,
          });
        }
        const repaired = yield* fs.rename(partial, to).pipe(
          Effect.orDie,
          Effect.tap(() =>
            Effect.sync(() => {
              renamed = true;
            }),
          ),
          Effect.andThen(
            git.run(project.path, ["worktree", "repair", "--", to]),
          ),
          Effect.andThen(findMoved(project, to)),
          Effect.result,
        );
        if (Result.isFailure(repaired)) {
          yield* undo;
          return yield* repaired.failure;
        }
      });

    const listedAt = (project: RegisteredProject, at: string) =>
      Effect.gen(function* () {
        const resolved = yield* fs
          .realPath(at)
          .pipe(Effect.orElseSucceed(() => ""));
        return (yield* identities(project)).find(
          (id) => id.path === at || (resolved !== "" && id.path === resolved),
        );
      });

    const findMoved = (project: RegisteredProject, to: string) =>
      listedAt(project, to).pipe(
        Effect.filterOrFail(
          Predicate.isNotUndefined,
          () => new WorktreeRefused({ reason: "move-not-listed", subject: to }),
        ),
      );

    const move = Effect.fn("Worktrees.move")(function* (
      located: Located,
      target: string,
    ) {
      const { project, worktree } = located;
      if (worktree.isPrimary) {
        return yield* new WorktreeRefused({
          reason: "move-primary",
          subject: "",
        });
      }
      const to = cleanPath(target);
      if (
        to === worktree.path ||
        (yield* fs.realPath(to).pipe(
          Effect.map((real) => real === worktree.path),
          Effect.orElseSucceed(() => false),
        ))
      ) {
        return {
          worktree: (yield* carry(project, worktree.path, to)).row,
          previousId: worktree.id,
        };
      }
      // Without this check, git worktree move nests the checkout inside an
      // existing directory.
      if (yield* occupied(to)) {
        return yield* new WorktreeRefused({
          reason: "move-destination-exists",
          subject: to,
        });
      }
      // Keep claimMove inside the uninterruptible region so interrupts cannot
      // leave an orphaned record.
      let crossed = false;
      const carried = yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          yield* claimMove(project, worktree.path, to);
          underWay.add(worktree.path);
          const link = yield* linkOf(worktree.path);
          return yield* Effect.gen(function* () {
            yield* fs
              .makeDirectory(path.dirname(to), { recursive: true })
              .pipe(Effect.orDie);
            yield* releaseHolders({
              projectId: project.id,
              worktreeId: worktree.id,
            });
            const moved = yield* git
              .run(project.path, ["worktree", "move", "--", worktree.path, to])
              .pipe(
                Effect.asVoid,
                Effect.catchTags({
                  GitCommandError: (error) =>
                    Git.stderrOf(error).toLowerCase().includes(crossDevice())
                      ? Effect.suspend(() => {
                          crossed = true;
                          return moveAcrossVolumes(
                            project,
                            worktree.path,
                            to,
                            restore,
                          );
                        })
                      : Effect.fail(error),
                }),
                Effect.result,
              );
            if (Result.isFailure(moved)) {
              // git renames the folder before updating admin metadata, so a
              // failure may still need repair and carry.
              if (!crossed && (yield* movedOnDisk(worktree.path, to, link))) {
                if (!(yield* relinked(project, to)))
                  return yield* moved.failure;
              } else {
                yield* forgetRecord(worktree.path);
                yield* pruneEmptyParents(to, project.path);
                return yield* moved.failure;
              }
            }
            const landed = yield* carry(project, worktree.path, to);
            if (crossed) yield* wipeLinkLast(worktree.path).pipe(Effect.ignore);
            // Keep the record when the dirty capture failed to follow so the
            // next resume retries it.
            if (landed.captured) yield* forgetRecord(worktree.path);
            return landed.row;
          }).pipe(
            Effect.onInterrupt(() => forgetRecord(worktree.path)),
            Effect.ensuring(Effect.sync(() => underWay.delete(worktree.path))),
          );
        }),
      );
      yield* pruneEmptyParents(worktree.path, project.path);
      return { worktree: carried, previousId: worktree.id };
    });

    const carryLease = Effect.fn("Worktrees.carryLease")(
      function* (fromPath: string, moved: WorktreeIdentity) {
        if (moved.isPrimary || !(yield* deviceFlag("portPool"))) return;
        const installed = yield* findExecutable("port-pool").pipe(
          Effect.provideContext(platform),
        );
        if (Option.isNone(installed)) return;
        const steps = [["release", fromPath]];
        if (yield* portPoolActive(moved)) steps.push(["ensure", moved.path]);
        for (const args of steps) {
          const code = yield* spawner.exitCode(
            ChildProcess.make("port-pool", args),
          );
          if (code !== 0) {
            yield* Effect.logWarning("port-pool failed after a move").pipe(
              Effect.annotateLogs({ args: args.join(" "), code }),
            );
          }
        }
      },
      (effect) => Effect.ignore(effect),
    );

    const carry = (
      project: RegisteredProject,
      fromPath: string,
      toPath: string,
      rekeyed = false,
    ) =>
      Effect.gen(function* () {
        const moved = yield* findMoved(project, toPath);
        const from = worktreeIdFromPath(fromPath);
        let captured = true;
        if (moved.id !== from) {
          // Only rekey rows once, since a new worktree created at fromPath
          // later owns the old id.
          if (!rekeyed) {
            yield* sql
              .withTransaction(
                Effect.all([
                  kept.rekeyRows(project, from, moved.id, {
                    fromPath,
                    toPath: moved.path,
                  }),
                  sql`UPDATE moving SET carried = 1
                    WHERE from_path = ${fromPath}`,
                ]),
              )
              .pipe(Effect.orDie);
          }
          captured =
            (yield* kept.rekeyCapture(project, from, moved.id)) === "followed";
          yield* carryLease(fromPath, moved);
        }
        return { row: yield* row({ project, worktree: moved }), captured };
      });

    const resumeOne = (record: MovingRow) =>
      Effect.gen(function* () {
        if (yield* live(record)) return;
        if (!(yield* takeOver(record))) return;
        underWay.add(record.from_path);
        yield* Effect.gen(function* () {
          const project = (yield* registry.listed).find(
            ({ id }) => id === record.project_id,
          );
          if (project === undefined) {
            return yield* forgetRecord(record.from_path);
          }
          if (record.partial !== null) {
            yield* wipe(record.partial).pipe(Effect.ignore);
          }
          if (
            (yield* listedAt(project, record.to_path)) === undefined &&
            (yield* movedOnDisk(
              record.from_path,
              record.to_path,
              record.link,
            )) &&
            !(yield* relinked(project, record.to_path))
          ) {
            return;
          }
          const atSource =
            (yield* listedAt(project, record.from_path)) !== undefined &&
            (record.link === "" ||
              (yield* holdsLink(record.from_path, record.link)));
          const landed =
            !atSource &&
            (yield* listedAt(project, record.to_path)) !== undefined &&
            (record.link === "" ||
              (yield* holdsLink(record.to_path, record.link)));
          if (landed) {
            const carried = yield* carry(
              project,
              record.from_path,
              record.to_path,
              record.carried === 1,
            );
            if (
              record.partial !== null &&
              (yield* holdsLink(record.from_path, record.link))
            ) {
              yield* wipeLinkLast(record.from_path).pipe(Effect.ignore);
            }
            yield* pruneEmptyParents(record.from_path, project.path);
            if (carried.captured) yield* forgetRecord(record.from_path);
            return;
          }
          if (
            atSource &&
            record.partial !== null &&
            (yield* listedAt(project, record.to_path)) === undefined &&
            ((yield* holdsLink(record.to_path, record.link)) ||
              (yield* sameGitFile(record.to_path, record.from_path)))
          ) {
            yield* wipeLinkLast(record.to_path).pipe(Effect.ignore);
          }
          yield* pruneEmptyParents(record.to_path, project.path);
          yield* forgetRecord(record.from_path);
        }).pipe(
          Effect.ensuring(Effect.sync(() => underWay.delete(record.from_path))),
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logWarning(
                "Couldn't finish an interrupted move",
                cause,
              ).pipe(
                Effect.annotateLogs({
                  from: record.from_path,
                  to: record.to_path,
                }),
              ),
        ),
      );

    const resumeMoves = Effect.gen(function* () {
      const records = yield* sql<MovingRow>`
        SELECT * FROM moving`.pipe(Effect.orDie);
      for (const record of records) yield* resumeOne(record);
    }).pipe(Effect.withSpan("Worktrees.resumeMoves"));

    const interruptedMoves = sql<MovingRow>`
      SELECT * FROM moving`.pipe(
      Effect.flatMap((records) =>
        Effect.filter(records, (record) =>
          Effect.map(live(record), (holds) => !holds),
        ),
      ),
      Effect.map((records) =>
        records.map((record) => ({
          fromPath: record.from_path,
          toPath: record.to_path,
          projectId: record.project_id,
        })),
      ),
      Effect.orDie,
    );

    const rename = Effect.fn("Worktrees.rename")(function* (
      project: RegisteredProject,
      worktreeId: string,
      requested: string,
    ) {
      const found = yield* identities(project);
      const worktree = found.find(({ id }) => id === worktreeId);
      if (worktree === undefined)
        return yield* new UnknownWorktreeError({ worktreeId });
      if (worktree.isPrimary) {
        return yield* new WorktreeRefused({
          reason: "rename-primary",
          subject: "",
        });
      }
      const name = requested.trim();
      if (name === "") {
        return yield* new WorktreeRefused({
          reason: "invalid-name",
          subject: name,
        });
      }
      yield* checkName(name);
      if (name === path.basename(worktree.path)) {
        return {
          worktree: yield* row({ project, worktree }),
          previousId: worktree.id,
        };
      }
      if (
        found.some(
          (other) =>
            other.id !== worktree.id &&
            path.basename(other.path).toLowerCase() === name.toLowerCase(),
        )
      ) {
        return yield* new WorktreeRefused({
          reason: "name-taken",
          subject: name,
        });
      }
      return yield* move(
        { project, worktree },
        path.join(path.dirname(worktree.path), name),
      );
    });

    const rekey = Effect.fn("Worktrees.rekey")(function* (
      project: RegisteredProject,
      from: string,
      toPath: string,
      options: {
        readonly expect?: string | null;
        readonly back?: boolean;
        readonly fromPath?: string;
      } = {},
    ) {
      const clean = cleanPath(toPath);
      const to = worktreeIdFromPath(clean);
      const { fromPath, ...rest } = options;
      if (to !== from) {
        yield* kept.rekey(project, from, to, {
          ...rest,
          ...(fromPath === undefined
            ? {}
            : { moved: { fromPath, toPath: clean } }),
        });
      }
      return to;
    });
    return {
      move,
      carryLease,
      rename,
      rekey,
      resumeMoves,
      interruptedMoves,
    };
  });

export type MovingArea = Effect.Success<ReturnType<typeof makeMoving>>;
