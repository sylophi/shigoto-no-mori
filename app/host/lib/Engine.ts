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
import type { CreatePhase, WorktreeBusy } from "@shigomori/contracts/schemas";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

// A create the app navigates away from at created goes on to its setup here,
// and ends with the graph.
export class EngineRuns extends Context.Service<
  EngineRuns,
  { readonly scope: Scope.Scope }
>()("sm/host/EngineRuns") {}

type Ids = { readonly projectId?: string; readonly worktreeId?: string };

// A change that keeps its worktree or project to itself: a removal, a move, or
// a create while its setup runs. The worktree's row shows it, and a second
// change of the worktree is refused for it.
export type Hold = { readonly ids: Ids; readonly busy: WorktreeBusy };

export class EngineChanges extends Context.Service<
  EngineChanges,
  {
    // What a quit waits on, each once: a removal or move per worktree or
    // project it holds, and a change made on a held one as that hold. A setup
    // is part of the create or landing that counts already.
    readonly kinds: () => ReadonlyArray<ChangeKind>;
    readonly holds: () => ReadonlyArray<Hold>;
    // A removal before a move before a setup.
    readonly holding: (ids: Ids) => Hold | undefined;
    // Emits to start with and as a hold starts, ends or changes phase.
    readonly held: Stream.Stream<void>;
    // Not counted with no kind, unless it runs inside a counted change.
    readonly counted: <A, E, R>(
      effect: Effect.Effect<A, E, R>,
      ids: Ids,
      kind: ChangeKind | undefined,
    ) => Effect.Effect<A, E, R>;
    // Until the scope closes. Two may hold one worktree, as a delete racing a
    // nuke does.
    readonly hold: (
      ids: ReadonlyArray<Ids>,
      kind: "remove" | "move",
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly setUp: (ids: Ids, phase: CreatePhase | undefined) => void;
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

const HOLD_ORDER = ["remove", "move", "create"] as const;

// A project's hold names no worktree.
const names = ({ ids }: Hold, on: Ids) =>
  ids.worktreeId === undefined
    ? ids.projectId === on.projectId
    : ids.worktreeId === on.worktreeId;

const changesLayer = Layer.effect(
  EngineChanges,
  Effect.gen(function* () {
    const changes = new Set<Change>();
    const held = new Set<Hold>();
    const tells = yield* PubSub.unbounded<void>({ replay: 1 });
    const tell = () => void PubSub.publishUnsafe(tells, undefined);
    tell();
    const holds = () =>
      [...held].toSorted(
        (a, b) =>
          HOLD_ORDER.indexOf(a.busy.kind) - HOLD_ORDER.indexOf(b.busy.kind),
      );
    return EngineChanges.of({
      kinds: () => {
        const taking = holds().filter(({ busy }) => busy.kind !== "create");
        const once = new Map(
          taking
            .toReversed()
            .map(({ ids, busy }) => [
              ids.worktreeId ?? ids.projectId,
              busy.kind,
            ]),
        );
        return [
          ...once.values(),
          ...[...changes]
            .filter(({ ids }) => !taking.some((hold) => names(hold, ids)))
            .map(({ kind }) => kind),
        ];
      },
      holds,
      holding: (ids) => holds().find((hold) => names(hold, ids)),
      held: Stream.fromPubSub(tells),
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
      hold: Effect.fn("EngineChanges.hold")(function* (
        on: ReadonlyArray<Ids>,
        kind: "remove" | "move",
      ) {
        const made = on.map((ids): Hold => ({ ids, busy: { kind } }));
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            for (const hold of made) held.add(hold);
            tell();
          }),
          () =>
            Effect.sync(() => {
              for (const hold of made) held.delete(hold);
              tell();
            }),
        );
      }),
      setUp: (ids, phase) => {
        for (const hold of held) {
          if (hold.busy.kind === "create" && names(hold, ids))
            held.delete(hold);
        }
        if (phase !== undefined)
          held.add({ ids, busy: { kind: "create", phase } });
        tell();
      },
    });
  }),
);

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
