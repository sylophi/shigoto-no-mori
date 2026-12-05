import type { BusyOperations } from "@shigomori/contracts/modules/session";
import * as Effect from "effect/Effect";
import { EngineChanges } from "../Engine";
import { Terminals } from "../terminals/Terminals";
import type { Runs } from "./runs";

export type ScriptsBusy = Omit<BusyOperations, "queuedMoves">;

export const makeUnderWay = (runs: Runs) =>
  Effect.gen(function* () {
    const terminals = yield* Terminals;
    const changes = yield* EngineChanges;
    return {
      busy: Effect.map(terminals.busy, (busyTerminals): ScriptsBusy => ({
        runningScripts: runs.count(),
        engineChanges: [...changes.kinds()],
        busyTerminals,
      })).pipe(Effect.withSpan("Scripts.busy")),
      // A hurried quit asks and moves on: an update's installer is waiting on
      // this process to exit, and a data-folder move has already reaped. A
      // script that ignores the ask may outlive it.
      quit: (hurried: boolean) =>
        hurried
          ? runs.stopAllNow
          : Effect.forEach(
              changes
                .holds()
                .flatMap(({ ids, busy }) =>
                  busy.kind === "create" ? [] : (ids.worktreeId ?? []),
                ),
              runs.stopWorktree,
              { concurrency: "unbounded", discard: true },
            ).pipe(Effect.andThen(runs.stopAll({ graceMs: 1_500 }))),
    };
  });
