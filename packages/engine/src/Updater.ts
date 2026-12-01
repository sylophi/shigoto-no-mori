// Works on the same files under the data dir as the app and a v2 Go sm, so
// any of them picks up where another left off. Every verification failure
// refuses the update.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import type { StagedManifest } from "@shigomori/contracts/schemas/runtime";
import type { Installation } from "./updater/installation.ts";
import { type Flavor } from "./flavor.ts";
import { makeFiles } from "./updater/files.ts";
import { makeFeeds } from "./updater/feeds.ts";
import { makeBundle } from "./updater/bundle.ts";
import { makeSignatures } from "./updater/signatures.ts";
import { makeStaging } from "./updater/staging.ts";
import { makeVelopack } from "./updater/velopack.ts";
import { makeVersions } from "./updater/versions.ts";
import { byPlatform } from "./platform.ts";
import { makeSwap } from "./updater/swap.ts";
import { makeRestart } from "./updater/restart.ts";
import { makeMethods } from "./updater/methods.ts";
import {
  AppStillRunning,
  HandoffFailed,
  type InstallError,
  InvalidAppPid,
  type NotInBundle,
  type QueryError,
  RelaunchFailed,
  type Running,
  type StageError,
  type Staged,
  type UpToDate,
  type UpdateAvailable,
  type UpdateInput,
  type Updated,
  type UpdatesUnavailable,
} from "./updater/documents.ts";
export { causeText, updaterFiles } from "./updater/documents.ts";
export type { Progress, Running, UpdateInput } from "./updater/documents.ts";

export class Updater extends Context.Service<
  Updater,
  {
    // The only file it may touch is the release list copy a prerelease build
    // keeps.
    readonly check: (
      input: UpdateInput,
    ) => Effect.Effect<
      UpToDate | UpdateAvailable,
      UpdatesUnavailable | QueryError
    >;
    readonly stage: (
      input: UpdateInput,
    ) => Effect.Effect<UpToDate | Staged, UpdatesUnavailable | StageError>;
    // With no app running the bundle is swapped here and nothing is launched.
    // A running app is asked to restart into it, so its confirmation shows.
    readonly update: (
      input: UpdateInput,
    ) => Effect.Effect<
      UpToDate | Updated,
      UpdatesUnavailable | StageError | InstallError | HandoffFailed
    >;
    // Newer than `version`, its bundle there.
    readonly staged: (
      version: string,
    ) => Effect.Effect<Option.Option<StagedManifest>>;
    // The replaced app restarts into it on its own (a Linux host's unit starts
    // it again).
    readonly install: (
      running: Running,
    ) => Effect.Effect<StagedManifest, NotInBundle | InstallError>;
    // Headless, so every outcome goes to updates/install.log as well.
    readonly finishInstall: (input: {
      readonly running: Running;
      readonly appPid: number;
      // Passed to the relaunched app so the lab drives the app it brings back.
      readonly feedUrl?: string;
      readonly releasesUrl?: string;
      readonly debugPort?: string;
    }) => Effect.Effect<
      void,
      | UpdatesUnavailable
      | InvalidAppPid
      | NotInBundle
      | AppStillRunning
      | InstallError
      | RelaunchFailed
    >;
  }
>()("sm/engine/Updater") {}

const make = Effect.fn("Updater.make")(function* (flavor: Flavor) {
  const files = yield* makeFiles({ flavor });
  const feeds = yield* makeFeeds({ flavor, files });
  const installation: Installation = yield* byPlatform({
    darwin: Effect.flatMap(makeSignatures({ files }), (signatures) =>
      makeBundle({ files, signatures }),
    ),
    linux: makeVersions({ flavor, files }),
    win32: makeVelopack({ flavor, files }),
  });
  const staging = yield* makeStaging({ files, feeds, installation });
  const swap = yield* makeSwap({ files, staging, installation });
  const restart = yield* makeRestart({ files });
  const methods = yield* makeMethods({
    files,
    feeds,
    installation,
    staging,
    swap,
    restart,
  });
  return Updater.of({ ...methods, staged: staging.staged });
});

export const layer = (flavor: Flavor) => Layer.effect(Updater, make(flavor));
