import { dirname, join } from "node:path";
import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as DataDirLock from "@shigomori/engine/DataDirLock";
import type { Flavor } from "@shigomori/engine/flavor";
import { doctorLayer, engineServices } from "@shigomori/engine/layer";
import * as Migration from "@shigomori/engine/Migration";
import { programFile } from "@shigomori/engine/executables";
import * as Paths from "@shigomori/engine/Paths";
import * as Store from "@shigomori/engine/Store";
import { StoreError } from "@shigomori/engine/storeErrors";
import * as Command from "effect/cli/Command";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Control from "./Control.ts";
import { holders } from "./holders.ts";
import { mirrorsOnDelete } from "./mirrorsOnDelete.ts";
import * as Transfer from "./Transfer.ts";

const open: Store.OpenDatabase = (filename, options) =>
  SqliteClient.make({ filename, ...options });
export const nativefs = join(
  dirname(process.execPath),
  programFile("nativefs"),
);
// Agents names it by a path that outlasts an update.
const sm = process.execPath;

export class Unmigrated extends Context.Service<
  Unmigrated,
  { readonly owed: boolean }
>()("sm/cli/Unmigrated") {}

// A 2.x data dir is the app's or `doctor --fix`'s to migrate: a hook or script
// must not move worktrees out from under running work. Until then writes are
// refused (`Store.fromFiles`).
export const engine = (flavor: Flavor) =>
  Layer.unwrap(
    Effect.map(Store.importOwed(open), (owed) =>
      Layer.mergeAll(mirrorsOnDelete, holders, Transfer.layer).pipe(
        Layer.provideMerge(Control.layer(flavor)),
        Layer.provideMerge(
          engineServices({
            flavor,
            store: owed ? Store.fromFiles(open, true) : Store.layer(open),
            open,
            nativefs,
            sm,
          }),
        ),
        Layer.provideMerge(Migration.layer),
        Layer.merge(Layer.succeed(Unmigrated, { owed })),
      ),
    ),
  ).pipe(Layer.provideMerge(Paths.layer(flavor)));

export const refuseUnmigrated = Effect.gen(function* () {
  if ((yield* Unmigrated).owed) {
    return yield* new StoreError({ category: "unmigrated", cause: undefined });
  }
});

// Held so no data-folder move starts mid command. A store-only write needs
// none, since a move's store refuses it.
const holdingLock = Layer.effectDiscard(
  Effect.flatMap(DataDirLock.DataDirLock, (lock) => lock.held),
);
export const changing = <Name extends string, Input, ContextInput, E, R>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
) => Command.provide(command, holdingLock);

export const changingWithFix = <
  Name extends string,
  Input extends { readonly fix: boolean },
  ContextInput,
  E,
  R,
>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
) =>
  Command.provide(command, (input) => (input.fix ? holdingLock : Layer.empty));

// Opens the store inside each run, so a store that won't open still gets its
// checklist.
export const doctor = (flavor: Flavor) =>
  doctorLayer({ flavor, open, nativefs });
