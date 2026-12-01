import type { BusyOperations } from "@shigomori/contracts/modules/session";
import * as Effect from "effect/Effect";
import { EngineChanges } from "../Engine";
import { Terminals } from "../terminals/Terminals";
import type { Marks } from "./marks";
import type { Runs } from "./runs";

export type ScriptsBusy = Omit<BusyOperations, "queuedMoves">;

export const makeUnderWay = ({
  marks,
  runs,
}: {
  readonly marks: Marks;
  readonly runs: Runs;
}) =>
  Effect.gen(function* () {
    const terminals = yield* Terminals;
    const engineChanges = yield* EngineChanges;
    return {
      busy: Effect.map(terminals.busy, (busyTerminals): ScriptsBusy => ({
        runningScripts: runs.count(),
        inflightDeletes: marks.removals(),
        inflightMoves: marks.moves(),
        // Counted once, as that removal or move.
        engineChanges: engineChanges
          .underWay()
          .filter(({ ids }) => !marks.underRemoval(ids))
          .map(({ kind }) => kind),
        busyTerminals,
      })).pipe(Effect.withSpan("Scripts.busy")),
      // A hurried quit asks and moves on: an update's installer is waiting on
      // this process to exit, and a data-folder move has already reaped. A
      // script that ignores the ask may outlive it.
      quit: (hurried: boolean) =>
        hurried
          ? runs.stopAllNow
          : Effect.forEach(marks.deleteIds(), runs.stopWorktree, {
              concurrency: "unbounded",
              discard: true,
            }).pipe(Effect.andThen(runs.stopAll({ graceMs: 1_500 }))),
    };
  });
