import { dirname, join } from "node:path";
import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as DataDirLock from "@shigomori/engine/DataDirLock";
import type { Flavor } from "@shigomori/engine/flavor";
import { doctorLayer, engineLayer } from "@shigomori/engine/layer";
import { programFile } from "@shigomori/engine/executables";
import type * as Store from "@shigomori/engine/Store";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Control from "./Control.ts";
import { holders } from "./holders.ts";
import { mirrorsOnDelete } from "./mirrorsOnDelete.ts";

const open: Store.OpenDatabase = (filename, options) =>
  SqliteClient.make({ filename, ...options });
export const nativefs = join(
  dirname(process.execPath),
  programFile("nativefs"),
);
// Agents names it by a path that outlasts an update.
const sm = process.execPath;

export const engine = (flavor: Flavor) =>
  Layer.mergeAll(mirrorsOnDelete, holders).pipe(
    Layer.provideMerge(Control.layer(flavor)),
    Layer.provideMerge(engineLayer({ flavor, open, nativefs, sm })),
  );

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
