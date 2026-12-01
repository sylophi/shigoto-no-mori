// Cross-process SQLite lock coordinating data-folder moves with worktree
// mutations.
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlError from "effect/sql/SqlError";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { DATA_DIR_LOCK } from "./footprint.ts";
import * as Paths from "./Paths.ts";
import type { OpenDatabase } from "./Store.ts";

const askedFor = (within: Duration.Input) => ({
  while: (error: unknown) =>
    error instanceof SqlError.SqlError &&
    Predicate.isTagged(error.reason, "LockTimeoutError"),
  schedule: Schedule.spaced("50 millis"),
  times: Math.ceil(Duration.toMillis(Duration.fromInputUnsafe(within)) / 50),
});

// Node's SQLite exposes errcode/errstr while Bun exposes code/message. 26/11
// are NOTADB/CORRUPT.
const nativeOf = (error: unknown) => {
  const cause =
    error instanceof SqlError.SqlError &&
    Predicate.hasProperty(error.reason, "cause")
      ? error.reason.cause
      : error;
  const errcode =
    Predicate.hasProperty(cause, "errcode") && typeof cause.errcode === "number"
      ? cause.errcode & 0xff
      : undefined;
  const code = Predicate.hasProperty(cause, "code") ? cause.code : undefined;
  return {
    broken:
      errcode === 26 ||
      errcode === 11 ||
      code === "SQLITE_NOTADB" ||
      code === "SQLITE_CORRUPT",
    words:
      Predicate.hasProperty(cause, "errstr") && typeof cause.errstr === "string"
        ? cause.errstr
        : cause instanceof Error
          ? cause.message
          : String(error),
  };
};

export class DataDirMoving extends Schema.TaggedError<DataDirMoving>()(
  "DataDirMoving",
  {},
) {
  override get message(): string {
    return "The data folder is being moved. Try again once that's done.";
  }
}

export class DataDirMoved extends Schema.TaggedError<DataDirMoved>()(
  "DataDirMoved",
  { to: Schema.String },
) {
  override get message(): string {
    return `The data folder moved to ${this.to}. Run it again.`;
  }
}

export class ChangesRunning extends Schema.TaggedError<ChangesRunning>()(
  "ChangesRunning",
  {},
) {
  override get message(): string {
    return "Another change to the worktrees is still running (in the app or a terminal). Try again when it finishes.";
  }
}

export class DataDirLockUnavailable extends Schema.TaggedError<DataDirLockUnavailable>()(
  "DataDirLockUnavailable",
  { file: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `The data folder's lock at ${this.file} can't be held (${this.reason}).`;
  }
}

export type TakeRefused = DataDirMoving | DataDirMoved | DataDirLockUnavailable;

const Holding = Context.Reference<boolean>("sm/engine/DataDirLock/Holding", {
  defaultValue: () => false,
});

export class DataDirLock extends Context.Service<
  DataDirLock,
  {
    readonly held: Effect.Effect<void, TakeRefused, Scope.Scope>;
    readonly guard: <A, E, R>(
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | TakeRefused, R>;
    readonly alone: <A, E, R>(
      effect: Effect.Effect<A, E, R>,
      within: Duration.Input,
    ) => Effect.Effect<A, E | ChangesRunning | DataDirLockUnavailable, R>;
  }
>()("sm/engine/DataDirLock") {}

export const layer = (open: OpenDatabase) =>
  Layer.effect(
    DataDirLock,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const paths = yield* Paths.Paths;
      const reactivity = yield* Reactivity.Reactivity;
      const dir = path.dirname(paths.pointerFile);
      const file = path.join(dir, DATA_DIR_LOCK);
      // Poll in JS with busyTimeout 0 because node:sqlite's busy wait blocks
      // the event loop, deadlocking in-process moves.
      const connect = Effect.gen(function* () {
        yield* fs.makeDirectory(dir, { recursive: true });
        const sql = yield* open(file, { disableWAL: true, busyTimeout: 0 });
        yield* sql`PRAGMA locking_mode = EXCLUSIVE`;
        return sql;
      }).pipe(Effect.provideService(Reactivity.Reactivity, reactivity));

      const holdShared = Effect.gen(function* () {
        const sql = yield* connect;
        yield* sql`SELECT count(*) FROM sqlite_schema`.pipe(
          Effect.retry(askedFor(Duration.seconds(2))),
        );
      });

      // Drop failed BEGIN IMMEDIATE connections so two exclusive waiters do not
      // deadlock holding shared locks.
      const holdAlone = (within: Duration.Input) =>
        Effect.gen(function* () {
          const outer = yield* Effect.scope;
          const until =
            (yield* Clock.currentTimeMillis) +
            Duration.toMillis(Duration.fromInputUnsafe(within));
          const reserve = Effect.gen(function* () {
            // Fork from outer scope so interruption at any point closes the
            // connection.
            const scope = yield* Scope.fork(outer);
            const exit = yield* Effect.exit(
              Scope.provide(
                Effect.tap(connect, (sql) => sql`BEGIN IMMEDIATE`),
                scope,
              ),
            );
            if (Exit.isFailure(exit)) {
              yield* Scope.close(scope, exit);
              return yield* exit;
            }
            return exit.value;
          });
          const sql = yield* reserve.pipe(Effect.retry(askedFor(within)));
          yield* sql`CREATE TABLE IF NOT EXISTS held (id INTEGER PRIMARY KEY)`;
          yield* sql`INSERT OR REPLACE INTO held (id) VALUES (1)`;
          const left = Math.max(0, until - (yield* Clock.currentTimeMillis));
          yield* sql`COMMIT`.pipe(
            Effect.retry(askedFor(Duration.millis(left))),
          );
        });

      const lockWritable = Effect.gen(function* () {
        const there = (at: string) =>
          fs.exists(at).pipe(Effect.orElseSucceed(() => false));
        const at = (yield* there(file))
          ? file
          : (yield* there(dir))
            ? dir
            : path.dirname(dir);
        return yield* fs.access(at, { writable: true }).pipe(Effect.isSuccess);
      });

      const takeShared = Effect.gen(function* () {
        const taken = yield* holdShared.pipe(
          Effect.as("held" as const),
          Effect.catchReason("SqlError", "LockTimeoutError", () =>
            Effect.succeed("busy" as const),
          ),
          Effect.catch((error) =>
            Effect.gen(function* () {
              // If the lock is corrupt or unwritable, moves will also fail, so
              // allow the change instead of blocking all work.
              const native = nativeOf(error);
              if (!native.broken && (yield* lockWritable)) {
                return yield* new DataDirLockUnavailable({
                  file,
                  reason: native.words,
                });
              }
              yield* Effect.logWarning(
                `[data] the data-folder lock at ${file} can't be held`,
                error,
              );
              return "unavailable" as const;
            }),
          ),
        );
        if (taken === "busy") return yield* new DataDirMoving();
        const now = yield* paths.current;
        if (
          path.resolve(now) !== path.resolve(paths.dataDir) ||
          !(yield* fs
            .exists(paths.dataDir)
            .pipe(Effect.orElseSucceed(() => true)))
        ) {
          return yield* new DataDirMoved({ to: now });
        }
      });

      // Process-wide shared lock refcounted across concurrent changes. Pending
      // moves refuse new non-nested changes, and a failed take fails all
      // waiters queued behind it.
      const joining = yield* Semaphore.make(1);
      let holders = 0;
      let opened: Scope.Closeable | undefined;
      let moving = 0;
      let takes = 0;
      let taking = false;
      let refused = 0;
      let refusal: Exit.Exit<void, TakeRefused> = Exit.void;
      const held = Effect.acquireRelease(
        Effect.suspend(() => {
          const queuedFor = taking ? takes : takes + 1;
          return joining.withPermits(1)(
            Effect.gen(function* () {
              const nested = yield* Holding;
              if (moving > 0 && !nested) return yield* new DataDirMoving();
              if (holders === 0) {
                if (refused >= queuedFor) return yield* refusal;
                takes += 1;
                taking = true;
                const scope = yield* Scope.make();
                const exit = yield* Effect.exit(
                  Scope.provide(takeShared, scope),
                );
                taking = false;
                if (Exit.isFailure(exit)) {
                  yield* Scope.close(scope, exit);
                  refused = takes;
                  refusal = exit;
                  return yield* exit;
                }
                opened = scope;
              }
              holders += 1;
            }),
          );
        }),
        () =>
          joining.withPermits(1)(
            Effect.gen(function* () {
              holders -= 1;
              if (holders > 0 || opened === undefined) return;
              const scope = opened;
              opened = undefined;
              yield* Scope.close(scope, Exit.void);
            }),
          ),
      );

      const guard = Effect.fn("DataDirLock.guard")(function* <A, E, R>(
        effect: Effect.Effect<A, E, R>,
      ) {
        return yield* Effect.scoped(
          Effect.andThen(held, Effect.provideService(effect, Holding, true)),
        );
      });

      const alone = Effect.fn("DataDirLock.alone")(function* <A, E, R>(
        effect: Effect.Effect<A, E, R>,
        within: Duration.Input,
      ) {
        moving += 1;
        return yield* Effect.scoped(
          Effect.andThen(
            holdAlone(within).pipe(
              Effect.catchReason("SqlError", "LockTimeoutError", () =>
                Effect.fail(new ChangesRunning()),
              ),
              Effect.catchTag(
                ["SqlError", "PlatformError"],
                (error) =>
                  new DataDirLockUnavailable({
                    file,
                    reason: nativeOf(error).words,
                  }),
              ),
            ),
            effect,
          ),
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              moving -= 1;
            }),
          ),
        );
      });

      return DataDirLock.of({ held, guard, alone });
    }),
  ).pipe(Layer.provide(Reactivity.layer));
