// A pidfile rather than a lock with a timeout, since staging holds it for a
// whole download.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { atoi } from "./doctorParse.ts";
import * as ProcessTable from "./ProcessTable.ts";

export class UpdateInProgress extends Schema.TaggedError<UpdateInProgress>()(
  "UpdateInProgress",
  { pid: Schema.Finite },
) {
  get documentCode(): string {
    return "update-in-progress";
  }

  override get message(): string {
    return `Another update is already in progress (pid ${this.pid}).`;
  }
}

export class StagingLockUnavailable extends Schema.TaggedError<StagingLockUnavailable>()(
  "StagingLockUnavailable",
  { path: Schema.String },
) {
  override get message(): string {
    return `Couldn't take the update staging lock at ${this.path}.`;
  }
}

// The holder's start time tells it from a recycled pid. A file with no
// start (v2's, or an unreadable one) holds while its pid lives.
export const stagingHolder = Effect.fn("stagingHolder")(function* (
  file: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const processTable = yield* ProcessTable.ProcessTable;
  const raw = yield* fs.readFileString(file).pipe(Effect.option);
  if (Option.isNone(raw)) return Option.none();
  const [pidText = "", startText] = raw.value.trim().split(/\s+/);
  const pid = atoi(pidText);
  // kill(0) and kill(-1) always "succeed".
  if (pid === undefined || pid < 2)
    return Option.some({ pid: 0, alive: false });
  const recorded = startText === undefined ? undefined : atoi(startText);
  return Option.some({
    pid,
    alive: yield* processTable.stillRunning(
      pid,
      recorded ?? ProcessTable.UNKNOWN_BIRTH,
    ),
  });
});

// A dead holder's file is claimed by renaming it first: the rename succeeds
// for exactly one contender, so two processes breaking the same stale lock
// can't each remove the other's fresh one.
export const acquireStagingLock = Effect.fn("acquireStagingLock")(function* (
  file: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processTable = yield* ProcessTable.ProcessTable;
  const attempt = Effect.gen(function* () {
    // Only an existing file is someone else's. Any other failure says so.
    const self = yield* processTable.startedAt(process.pid);
    const taken = yield* fs
      .writeFileString(
        file,
        Option.isSome(self)
          ? `${process.pid} ${self.value}\n`
          : `${process.pid}\n`,
        { flag: "wx", mode: 0o644 },
      )
      .pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => Predicate.isTagged(error.reason, "AlreadyExists"),
          () => Effect.succeed(false),
        ),
      );
    if (taken) return true;
    const holder = yield* stagingHolder(file);
    if (Option.isSome(holder) && holder.value.alive) {
      return yield* new UpdateInProgress({ pid: holder.value.pid });
    }
    const stale = `${file}.stale-${process.pid}`;
    yield* fs
      .rename(file, stale)
      .pipe(Effect.andThen(fs.remove(stale)), Effect.ignore);
    return false;
  });
  const take = Effect.gen(function* () {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    const taken = yield* attempt.pipe(
      Effect.repeat({ until: (done) => done, times: 2 }),
    );
    if (!taken) return yield* new StagingLockUnavailable({ path: file });
  });
  yield* Effect.acquireRelease(take, () => fs.remove(file).pipe(Effect.ignore));
});
