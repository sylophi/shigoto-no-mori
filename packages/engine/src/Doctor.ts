// The checks only read. A fix runs only repairs whose outcome is unambiguous.
// It must answer when the store can't open (`standalone`).
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { makeReads } from "./doctor/reads.ts";
import { makeEnvironmentChecks } from "./doctor/environmentChecks.ts";
import { makeDataDirChecks } from "./doctor/dataDirChecks.ts";
import { makeLeftoverChecks } from "./doctor/leftoverChecks.ts";
import { makeProjectChecks } from "./doctor/projectChecks.ts";
import { makeChecklist } from "./doctor/checklist.ts";
import { makeWithoutStore } from "./doctor/withoutStore.ts";
import { makeFinishing } from "./doctor/finishing.ts";
import {
  type DoctorDocument,
  type RunInput,
  type StoreServices,
} from "./doctor/documents.ts";
export type {
  DoctorDocument,
  Group,
  Repair,
  RunInput,
  Status,
} from "./doctor/documents.ts";

export class Doctor extends Context.Service<
  Doctor,
  {
    // With `fix`, the repairs run in order and the checks run again, so the
    // document describes the world after them.
    readonly run: (input: RunInput) => Effect.Effect<DoctorDocument>;
  }
>()("sm/engine/Doctor") {}

const make = Effect.gen(function* () {
  const reads = yield* makeReads;
  const environmentChecks = yield* makeEnvironmentChecks({ reads });
  const dataDirChecks = yield* makeDataDirChecks({ reads });
  const leftoverChecks = yield* makeLeftoverChecks({ reads });
  const projectChecks = yield* makeProjectChecks({ reads, dataDirChecks });
  const checklist = yield* makeChecklist({
    reads,
    environmentChecks,
    dataDirChecks,
    leftoverChecks,
    projectChecks,
  });
  const withoutStore = yield* makeWithoutStore({ dataDirChecks, checklist });
  const { finish } = yield* makeFinishing;
  return {
    run: (input: RunInput) => finish(input, checklist.checkAll(input)),
    withoutState: (input: RunInput, failed?: unknown) =>
      finish(input, withoutStore.checkWithoutState(input, failed)),
    dataDirUsable: Effect.map(
      dataDirChecks.checkDataDir,
      ({ usable }) => usable,
    ),
  };
});

export const layer = Layer.effect(
  Doctor,
  Effect.gen(function* () {
    const checks = yield* make;
    const store = yield* Effect.context<StoreServices>();
    return Doctor.of({
      run: Effect.fn("Doctor.run")(function* (input: RunInput) {
        return yield* Effect.provideContext(checks.run(input), store);
      }),
    });
  }),
);

// A store that won't open, or no data dir (which building the store would
// create), runs only the checks that need no state.
export const standalone = <R>(store: Layer.Layer<StoreServices, unknown, R>) =>
  Layer.effect(
    Doctor,
    Effect.gen(function* () {
      const checks = yield* make;
      const context = yield* Effect.context<R>();
      return Doctor.of({
        run: Effect.fn("Doctor.run")(function* (input: RunInput) {
          if (!(yield* checks.dataDirUsable)) {
            return yield* checks.withoutState(input);
          }
          return yield* Effect.gen(function* () {
            const built = yield* Effect.exit(Layer.build(store));
            if (Exit.isSuccess(built)) {
              return yield* Effect.provideContext(
                checks.run(input),
                built.value,
              );
            }
            if (Cause.hasInterruptsOnly(built.cause)) {
              return yield* Effect.interrupt;
            }
            return yield* checks.withoutState(input, Cause.squash(built.cause));
          }).pipe(Effect.scoped, Effect.provideContext(context));
        }),
      });
    }),
  );
