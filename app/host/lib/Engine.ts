// The terminal opens the same database file with Bun's driver, and SQLite
// serializes the two processes' writes.
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as DataDirLock from "@shigomori/engine/DataDirLock";
import type { Flavor } from "@shigomori/engine/flavor";
import { migratingEngineLayer } from "@shigomori/engine/layer";
import { messageOf } from "@shigomori/engine/errorDocument";
import * as Store from "@shigomori/engine/Store";
import { storeErrorOf } from "@shigomori/engine/storeErrors";
import {
  type CallFailure,
  errorCodeOf,
  isContractError,
  isEntityGoneError,
  RemoteCallError,
  type UnknownProjectError,
  type UnknownWorktreeError,
} from "@shigomori/contracts/errors";
import type { ChangeKind } from "@shigomori/contracts/modules/session";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

// A create the app navigates away from at created goes on to its setup here,
// and ends with the graph.
export class EngineRuns extends Context.Service<
  EngineRuns,
  { readonly scope: Scope.Scope }
>()("sm/host/EngineRuns") {}

type Ids = { readonly projectId?: string; readonly worktreeId?: string };

export type UnderWay = { readonly ids: Ids; readonly kind: ChangeKind };

export class EngineChanges extends Context.Service<
  EngineChanges,
  {
    readonly underWay: () => ReadonlyArray<UnderWay>;
    // Not counted with no kind, unless it runs inside a counted change.
    readonly counted: <A, E, R>(
      effect: Effect.Effect<A, E, R>,
      ids: Ids,
      kind: ChangeKind | undefined,
    ) => Effect.Effect<A, E, R>;
  }
>()("sm/host/EngineChanges") {}

const open: Store.OpenDatabase = (filename, options) =>
  SqliteClient.make({ filename, ...options });

const runsLayer = Layer.effect(
  EngineRuns,
  Effect.map(Effect.scope, (scope) => EngineRuns.of({ scope })),
);

// A change nested in a counted one (a landing's create) holds that one, which
// ends with the last of them, and names it when it was counted with no names.
type Change = { ids: Ids; readonly kind: ChangeKind; holders: number };
const Counting = Context.Reference<Change | undefined>(
  "sm/host/EngineChanges/Counting",
  { defaultValue: () => undefined },
);

const changesLayer = Layer.sync(EngineChanges, () => {
  const changes = new Set<Change>();
  return EngineChanges.of({
    underWay: () => [...changes].map(({ ids, kind }) => ({ ids, kind })),
    counted: Effect.fn("EngineChanges.counted")(function* <A, E, R>(
      effect: Effect.Effect<A, E, R>,
      ids: Ids,
      kind: ChangeKind | undefined,
    ) {
      const change =
        (yield* Counting) ??
        (kind === undefined ? undefined : { ids: {}, kind, holders: 0 });
      if (change === undefined) return yield* effect;
      if (change.ids.projectId === undefined) change.ids = { ...ids };
      return yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          change.holders += 1;
          changes.add(change);
        }),
        () => Effect.provideService(effect, Counting, change),
        () =>
          Effect.sync(() => {
            change.holders -= 1;
            if (change.holders === 0) changes.delete(change);
          }),
      );
    }),
  });
});

export const layer = (options: {
  readonly flavor: Flavor;
  readonly nativefs: string;
  readonly sm: string;
}) =>
  migratingEngineLayer({
    ...options,
    store: Store.layer(open),
    open,
  }).pipe(
    // Read when the graph is built, after the launch rebuilt the env from the
    // login shell. Effect's default reads it once, whenever first asked, which
    // may be before.
    Layer.provide(
      ConfigProvider.layer(Effect.sync(() => ConfigProvider.fromEnv())),
    ),
    Layer.merge(runsLayer),
    Layer.merge(changesLayer),
  );

export type Services = Layer.Success<ReturnType<typeof layer>>;

export class EngineCallError extends Schema.TaggedError<EngineCallError>()(
  "EngineCallError",
  { reason: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return this.reason;
  }
}

// A gone project or worktree stays the contract's error, which the renderer
// reads by tag.
export const engineFailure = (
  error: unknown,
): UnknownProjectError | UnknownWorktreeError | EngineCallError =>
  isEntityGoneError(error)
    ? error
    : new EngineCallError({ reason: messageOf(error), cause: error });

// For a host service whose failure can leave by some way other than a call's
// transport.
export const asCall = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError(engineFailure));

// The host's store refuses as moved only while the host's own move runs or is
// unsettled, which is what the move's lock refuses a change with.
export const hostCallFailure = (error: unknown): CallFailure =>
  isContractError(error)
    ? error
    : new RemoteCallError({
        text:
          storeErrorOf(error)?.category === "moved"
            ? new DataDirLock.DataDirMoving().message
            : messageOf(error),
        code: errorCodeOf(error),
      });

// Every hold of the DataDirLock the host takes passes here, so no data-folder
// move starts under a change on disk. A write that only touches the store holds
// nothing: a move's store refuses it. ids let a change of a worktree being
// removed or moved count as that removal or move.
export const changing = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  ids: Ids,
  kind?: ChangeKind,
) =>
  Effect.flatMap(EngineChanges, (changes) =>
    changes.counted(
      Effect.flatMap(DataDirLock.DataDirLock, (lock) => lock.guard(effect)),
      ids,
      kind,
    ),
  );
