// Built before the store and WtFolder, so a process can show it while the
// store is still opening.
import type {
  MigrationProgress,
  WorktreeMoveStep,
} from "@shigomori/contracts/schemas/migration";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

export class Migration extends Context.Service<
  Migration,
  {
    readonly current: Effect.Effect<MigrationProgress>;
    // The current value, then each change.
    readonly changes: Stream.Stream<MigrationProgress>;
    readonly update: (
      f: (migration: MigrationProgress) => MigrationProgress,
    ) => Effect.Effect<void>;
  }
>()("sm/engine/Migration") {}

export const WAITING_MOVE: WorktreeMoveStep = {
  state: "waiting",
  moved: 0,
  total: 0,
  current: null,
  stuck: [],
};

export const make = Effect.gen(function* () {
  const ref = yield* SubscriptionRef.make<MigrationProgress>({
    planned: false,
    import: null,
    worktrees: null,
  });
  return Migration.of({
    current: SubscriptionRef.get(ref),
    changes: SubscriptionRef.changes(ref),
    update: Effect.fn("Migration.update")(function* (
      f: (migration: MigrationProgress) => MigrationProgress,
    ) {
      yield* SubscriptionRef.update(ref, f);
    }),
  });
});

export const layer = Layer.effect(Migration, make);
