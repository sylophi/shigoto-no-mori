// The checks only read. A fix runs only repairs whose outcome is unambiguous.
// It must answer when the store can't open (`standalone`).
import { pluralize } from "@shigomori/contracts/words";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { makeReads } from "./doctor/reads.ts";
import { makeEnvironmentChecks } from "./doctor/environmentChecks.ts";
import { makeDataDirChecks } from "./doctor/dataDirChecks.ts";
import { makeLeftoverChecks } from "./doctor/leftoverChecks.ts";
import { makeProjectChecks } from "./doctor/projectChecks.ts";
import { makeChecklist } from "./doctor/checklist.ts";
import { makeFileReads } from "./doctor/fileReads.ts";
import { makeWithoutStore } from "./doctor/withoutStore.ts";
import { makeFinishing } from "./doctor/finishing.ts";
import * as Migration from "./Migration.ts";
import * as Paths from "./Paths.ts";
import * as WtFolder from "./WtFolder.ts";
import {
  type DoctorDocument,
  type Entry,
  type FileReads,
  type RunInput,
  type StoreServices,
  check,
  isStoreImportError,
} from "./doctor/documents.ts";
export type {
  DoctorDocument,
  Finding,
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
  const fileReads = yield* makeFileReads({ dataDirChecks });
  const withoutStore = yield* makeWithoutStore({ dataDirChecks, checklist });
  const { finish } = yield* makeFinishing;
  return {
    // With `files`, they read the 2.x files the store refused.
    run: (
      input: RunInput,
      files: Option.Option<FileReads>,
      amend?: (
        entries: ReadonlyArray<Entry<StoreServices>>,
      ) => ReadonlyArray<Entry<StoreServices>>,
    ) =>
      finish(
        input,
        Effect.map(checklist.checkAll(input, files), (entries) =>
          amend === undefined ? entries : amend(entries),
        ),
      ),
    ...fileReads,
    withoutState: (input: RunInput, failed: boolean) =>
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
        return yield* Effect.provideContext(
          checks.run(input, Option.none()),
          store,
        );
      }),
    });
  }),
);

// The fix's part of the migration, the moves into `wt/` a start left
// owed among it, in the repairs' words.
const migrated = (imported: boolean) =>
  Effect.gen(function* () {
    yield* (yield* WtFolder.WtFolder).drain;
    const { worktrees } = yield* (yield* Migration.Migration).current;
    const n = worktrees?.moved ?? 0;
    return [
      ...(imported ? ["imported the projects and settings from v2"] : []),
      ...(n === 0 ? [] : [`moved ${pluralize(n, "worktree")} into wt/`]),
    ];
  });

// An import the store refused reads the files leniently instead. Any other
// failure to open, or no data dir (which building the store would create),
// runs only the checks that need no state.
export const standalone = <R>(
  store: Layer.Layer<StoreServices, unknown, R>,
  files: Layer.Layer<StoreServices, unknown, R>,
  unmigratedFiles: Layer.Layer<StoreServices, unknown, R>,
  owed: Effect.Effect<boolean, unknown, R>,
) =>
  Layer.effect(
    Doctor,
    Effect.gen(function* () {
      const checks = yield* make;
      const context = yield* Effect.context<R | Migration.Migration>();
      const { binaryName } = yield* Paths.Paths;
      const unmigrated = (entries: ReadonlyArray<Entry<StoreServices>>) => {
        const at = entries.findLastIndex(({ group }) => group === "Data dir");
        const line = check("Data dir", "v2-data-dir", "v2 data").warn(
          "Not moved to v3 yet: the projects, settings and worktrees are read as v2 left them",
          `Open the app to move them, or run \`${binaryName} doctor --fix\`.`,
        );
        // The v2 files are its to import, not leftovers.
        return entries
          .toSpliced(at + 1, 0, line)
          .filter(({ id }) => id !== "v2-files");
      };
      return Doctor.of({
        run: Effect.fn("Doctor.run")(function* (input: RunInput) {
          if (!(yield* checks.dataDirUsable)) {
            return yield* checks.withoutState(input, false);
          }
          return yield* Effect.gen(function* () {
            const v2 = yield* owed.pipe(Effect.orElseSucceed(() => false));
            const reading = v2 && input.fix === undefined;
            const amend = reading ? unmigrated : undefined;
            const built = yield* Effect.exit(
              Layer.build(reading ? unmigratedFiles : store),
            );
            if (Exit.isSuccess(built)) {
              return yield* Effect.provideContext(
                Effect.gen(function* () {
                  const moved =
                    input.fix === undefined ? [] : yield* migrated(v2);
                  const doc = yield* checks.run(input, Option.none(), amend);
                  return { ...doc, repaired: [...moved, ...doc.repaired] };
                }),
                built.value,
              );
            }
            if (Cause.hasInterruptsOnly(built.cause)) {
              return yield* Effect.interrupt;
            }
            const refused = Option.filter(
              Cause.findErrorOption(built.cause),
              isStoreImportError,
            );
            if (Option.isNone(refused)) {
              return yield* checks.withoutState(input, true);
            }
            const read = yield* Effect.exit(Layer.build(files));
            if (Exit.isFailure(read)) {
              return yield* checks.withoutState(input, true);
            }
            return yield* Effect.provideContext(
              checks.run(
                input,
                Option.some(yield* checks.readFiles(refused.value)),
                amend,
              ),
              read.value,
            );
          }).pipe(Effect.scoped, Effect.provideContext(context));
        }),
      });
    }),
  );
