import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Config from "../Config.ts";
import * as Terrier from "../Terrier.ts";
import * as WorktreeData from "../WorktreeData.ts";
import { type RunInput, check, listProjects } from "./documents.ts";
import type { EnvironmentChecksArea } from "./environmentChecks.ts";
import type { DataDirChecksArea } from "./dataDirChecks.ts";
import type { LeftoverChecksArea } from "./leftoverChecks.ts";
import type { ProjectChecksArea } from "./projectChecks.ts";
import type { ReadsArea } from "./reads.ts";

export const makeChecklist = ({
  reads,
  environmentChecks,
  dataDirChecks,
  leftoverChecks,
  projectChecks,
}: {
  readonly reads: ReadsArea;
  readonly environmentChecks: EnvironmentChecksArea;
  readonly dataDirChecks: DataDirChecksArea;
  readonly leftoverChecks: LeftoverChecksArea;
  readonly projectChecks: ProjectChecksArea;
}) =>
  Effect.gen(function* () {
    const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

    const { checkGit, checkGh, checkApp, checkPath, checkShellHook } =
      environmentChecks;
    const {
      checkDataDir,
      checkGlobalConfig,
      checkRegistry,
      checkStaleLocks,
      readStagingHolder,
      checkStagingLock,
      checkUpdateLeftovers,
      checkPortAllocations,
      launcherFindings,
      checkTerrier,
      checkDormantState,
      checkBookkeeping,
    } = dataDirChecks;
    const { checkOrphanTunnel, checkOrphanScripts } = leftoverChecks;
    const { checkProjects } = projectChecks;
    const checkEnvironment = (input: RunInput) =>
      Effect.gen(function* () {
        return [
          yield* checkGit,
          yield* checkGh,
          yield* checkApp(input),
          yield* checkPath(input),
          yield* checkShellHook(input),
        ];
      });

    const checkProcesses = Effect.gen(function* () {
      return [...(yield* checkOrphanTunnel), ...(yield* checkOrphanScripts)];
    });

    const checkAll = (input: RunInput) =>
      Effect.gen(function* () {
        const terrier = yield* Terrier.Terrier;
        const config = yield* Config.Config;
        const data = yield* WorktreeData.WorktreeData;
        const listing = yield* terrier.listing;
        const listed = yield* listProjects(listing);
        const { projects } = listed;
        const { complete } = listed;
        const device = (yield* config.read({ kind: "device" })) ?? {};
        const portPool = yield* Effect.cached(
          reads
            .portPoolListing(yield* config.device("portPool"))
            .pipe(Effect.provideContext(platform)),
        );
        const holder = yield* readStagingHolder;
        const kept = yield* data.kept;
        const environment = yield* checkEnvironment(input);
        const dir = yield* checkDataDir;
        const dataDirGroup = dir.usable
          ? [
              dir.entry,
              // The store keeps no trace of settings nobody set.
              checkGlobalConfig(
                Option.liftPredicate(
                  device,
                  (doc) => Object.keys(doc).length > 0,
                ),
              ),
              yield* checkRegistry,
              yield* checkStaleLocks,
              ...checkStagingLock(holder),
              ...(yield* checkUpdateLeftovers(input.version, holder)),
              ...(yield* checkPortAllocations(yield* portPool)),
              ...(yield* launcherFindings(
                check("Data dir", "launchers", "launchers"),
                device,
                "config launcher rm",
                "",
              )),
              ...checkTerrier(yield* config.device("terrier"), listing),
              ...(yield* checkDormantState(projects, complete, kept)),
            ]
          : [dir.entry];
        const processes = yield* checkProcesses;
        const checked = yield* checkProjects(projects, portPool);
        // Once the projects' checkouts are listed.
        const bookkeeping = dir.usable
          ? yield* checkBookkeeping(
              projects,
              complete,
              new Map(
                checked.flatMap(({ project, identities }) =>
                  Option.isSome(identities)
                    ? [[project.id, identities.value] as const]
                    : [],
                ),
              ),
              kept,
            )
          : [];
        return [
          ...environment,
          ...dataDirGroup,
          ...bookkeeping,
          ...processes,
          ...checked.flatMap(({ entries: found }) => found),
        ];
      }).pipe(Effect.provideContext(platform));

    return { checkEnvironment, checkOrphanTunnel, checkAll };
  });

export type ChecklistArea = Effect.Success<ReturnType<typeof makeChecklist>>;
