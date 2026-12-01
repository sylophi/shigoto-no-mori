import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { watchedTables } from "./migrations/changes.ts";
import * as Paths from "./Paths.ts";

export type Table = (typeof watchedTables)[number];

// The WAL's first event can come before the commit reads as one, so a look
// follows once the writes have been quiet this long.
const SETTLE = Duration.millis(100);
// For a commit no event announced: one made before the watch was up, or after
// it failed.
const BACKSTOP = Duration.seconds(10);

// The terminal doesn't watch.
export class StoreChanges extends Context.Service<
  StoreChanges,
  {
    // Subscribed by the time it returns, so a view subscribes before it reads
    // and misses nothing.
    readonly subscribe: Effect.Effect<
      Stream.Stream<ReadonlySet<Table>>,
      never,
      Scope.Scope
    >;
    // Told to the subscribers by the time it returns. For a process's own
    // commit, which the watch reports a moment later.
    readonly look: Effect.Effect<void>;
    // Before a data-folder move renames the data dir. Folds the WAL into the
    // store file so a move across volumes copies it whole.
    readonly release: Effect.Effect<void>;
  }
>()("sm/engine/StoreChanges") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const { store } = yield* Paths.Paths;
  const pubsub = yield* Effect.acquireRelease(
    PubSub.unbounded<ReadonlySet<Table>>(),
    PubSub.shutdown,
  );
  // The data version moves when another connection commits.
  const written = sql<{
    readonly own: number;
    readonly other: number;
  }>`SELECT total_changes() AS own, data_version AS other FROM pragma_data_version`.pipe(
    Effect.map(([row]) => `${row?.own} ${row?.other}`),
  );
  const versions = sql<{
    readonly name: string;
    readonly version: number;
  }>`SELECT name, version FROM changes`.pipe(
    Effect.map((rows) => new Map(rows.map((row) => [row.name, row.version]))),
  );
  const seen = yield* Ref.make({
    written: yield* written,
    versions: yield* versions,
  });
  // Two looks at once would publish one change twice.
  const looking = yield* Semaphore.make(1);
  const look = Effect.gen(function* () {
    const last = yield* Ref.get(seen);
    const now = yield* written;
    if (now === last.written) return;
    const next = yield* versions;
    yield* Ref.set(seen, { written: now, versions: next });
    const changed = new Set(
      watchedTables.filter(
        (table) => next.get(table) !== last.versions.get(table),
      ),
    );
    if (changed.size > 0) yield* PubSub.publish(pubsub, changed);
  }).pipe(
    // The next write looks again.
    Effect.ignore,
    looking.withPermit,
  );
  // A look finds nothing when a burst of writes was one commit, or a
  // checkpoint. A watch that fails leaves the backstop.
  const watching = yield* FiberHandle.make();
  yield* FiberHandle.run(
    watching,
    Stream.merge(
      fs.watch(`${store}-wal`).pipe(Stream.ignore({ log: "Warn" })),
      Stream.tick(BACKSTOP),
    ).pipe(
      Stream.tap(() => look),
      Stream.debounce(SETTLE),
      Stream.runForEach(() => look),
    ),
  );
  return StoreChanges.of({
    subscribe: PubSub.subscribe(pubsub).pipe(
      Effect.map(Stream.fromSubscription),
    ),
    look,
    release: FiberHandle.clear(watching).pipe(
      Effect.andThen(sql`PRAGMA wal_checkpoint(TRUNCATE)`),
      // A checkpoint a reader holds back leaves the log, which the copy carries
      // as well.
      Effect.ignore,
      Effect.withSpan("StoreChanges.release"),
    ),
  });
});

export const layer = Layer.effect(StoreChanges, make);
