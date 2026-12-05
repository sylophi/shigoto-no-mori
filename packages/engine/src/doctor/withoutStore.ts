// The doctor's checks that need no state, for a data dir the store won't open.
import { tildify } from "@shigomori/contracts/projectPaths";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Paths from "../Paths.ts";
import { isStoreOpenError } from "../Store.ts";
import { type RunInput, check } from "./documents.ts";
import type { DataDirChecksArea } from "./dataDirChecks.ts";
import type { ChecklistArea } from "./checklist.ts";

export const makeWithoutStore = ({
  dataDirChecks,
  checklist,
}: {
  readonly dataDirChecks: DataDirChecksArea;
  readonly checklist: ChecklistArea;
}) =>
  Effect.gen(function* () {
    const paths = yield* Paths.Paths;
    const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

    const { home, dataDir } = paths;
    const {
      checkDataDir,
      checkStaleLocks,
      readStagingHolder,
      checkStagingLock,
      checkUpdateLeftovers,
    } = dataDirChecks;
    const { checkEnvironment, checkOrphanTunnel } = checklist;
    // `failed`, what the store refused to open with, is a line of its own
    // unless the data dir's line already says why.
    const checkWithoutState = (input: RunInput, failed: unknown) =>
      Effect.gen(function* () {
        const environment = yield* checkEnvironment(input);
        const dir = yield* checkDataDir;
        const processes = yield* checkOrphanTunnel;
        if (!dir.usable) return [...environment, dir.entry, ...processes];
        const holder = yield* readStagingHolder;
        const store = isStoreOpenError(failed) ? failed.store : undefined;
        return [
          ...environment,
          dir.entry,
          ...(failed !== undefined && dir.entry.status !== "fail"
            ? [
                check("Data dir", "store", "store").fail(
                  `${tildify(paths.store, home)} can't be opened, so no command can run`,
                  store?.otherVersion === true
                    ? store.message
                    : `Check the permissions on ${tildify(dataDir, home)}.`,
                ),
              ]
            : []),
          yield* checkStaleLocks,
          ...checkStagingLock(holder),
          ...(yield* checkUpdateLeftovers(input.version, holder)),
          ...processes,
        ];
      }).pipe(Effect.provideContext(platform));

    return { checkWithoutState };
  });
