import * as DataDirLock from "./DataDirLock.ts";
import * as DataDirMove from "./dataDirMove.ts";
import * as Agents from "./Agents.ts";
import * as Bundle from "./Bundle.ts";
import * as CarryOver from "./CarryOver.ts";
import * as CloneCheckout from "./CloneCheckout.ts";
import * as Config from "./Config.ts";
import * as NativeFs from "./NativeFs.ts";
import * as Dirty from "./Dirty.ts";
import * as Doctor from "./Doctor.ts";
import type { Flavor } from "./flavor.ts";
import * as Git from "./Git.ts";
import * as GitHub from "./GitHub.ts";
import * as Hygiene from "./Hygiene.ts";
import * as Icons from "./Icons.ts";
import * as Identity from "./Identity.ts";
import * as Launchers from "./Launchers.ts";
import * as Landing from "./Landing.ts";
import * as Layout from "./Layout.ts";
import * as Lifecycle from "./Lifecycle.ts";
import * as MirrorAgreements from "./MirrorAgreements.ts";
import * as MirrorHistory from "./MirrorHistory.ts";
import * as Open from "./Open.ts";
import * as Paths from "./Paths.ts";
import * as Projects from "./Projects.ts";
import * as Registry from "./Registry.ts";
import * as RunningScripts from "./RunningScripts.ts";
import * as SavedTerminals from "./SavedTerminals.ts";
import * as Scripts from "./Scripts.ts";
import * as ShellIntegration from "./ShellIntegration.ts";
import * as SharedSettings from "./SharedSettings.ts";
import * as Store from "./Store.ts";
import * as Terrier from "./Terrier.ts";
import * as Updater from "./Updater.ts";
import * as Usage from "./Usage.ts";
import * as WorktreeData from "./WorktreeData.ts";
import * as Worktrees from "./Worktrees.ts";
import { childDefaults } from "./processes.ts";
import * as ProcessTable from "./ProcessTable.ts";
import * as Shells from "./Shells.ts";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

type EngineOptions = {
  readonly flavor: Flavor;
  readonly open: Store.OpenDatabase;
  readonly nativefs: string;
  readonly sm: string;
};

const storeServices = (open: Store.OpenDatabase) =>
  Worktrees.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layout.layer,
        Registry.layer,
        GitHub.layer,
        Lifecycle.layer,
        CarryOver.layer,
      ),
    ),
    // Below Registry, which forgets a removed project's clone records.
    Layer.provideMerge(CloneCheckout.layer),
    Layer.provideMerge(Terrier.layer),
    // Above Identity and SharedSettings, which an edit is stamped with.
    Layer.provideMerge(Config.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        WorktreeData.layer,
        Dirty.layer,
        Usage.layer,
        Identity.layer,
        Icons.layer,
        SharedSettings.layer,
        SavedTerminals.layer,
        RunningScripts.layer,
        MirrorAgreements.layer,
        MirrorHistory.layer,
      ),
    ),
    Layer.provideMerge(Store.layer(open)),
  );

const services = (options: EngineOptions) =>
  Agents.layer(options.sm).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Landing.layer,
        Projects.layer,
        Doctor.layer,
        Bundle.layer,
        Open.layer,
      ),
    ),
    Layer.provideMerge(Hygiene.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        Launchers.layer,
        ShellIntegration.layer,
        Scripts.layer,
        Updater.layer(options.flavor).pipe(
          Layer.provide(FetchHttpClient.layer),
        ),
      ),
    ),
    Layer.provideMerge(storeServices(options.open)),
    Layer.provideMerge(
      Layer.mergeAll(
        NativeFs.layer(options.nativefs),
        Git.layer,
        DataDirLock.layer(options.open),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        ProcessTable.layer(options.nativefs),
        Shells.layer(options.nativefs),
      ),
    ),
    Layer.provideMerge(childDefaults),
  );

// A data-folder move's journal is settled before anything reads a worktree
// by its id.
export const engineLayer = (options: EngineOptions) =>
  DataDirMove.settleLayer.pipe(
    Layer.provideMerge(services(options)),
    Layer.provideMerge(Paths.layer(options.flavor)),
  );

// The app's engine, which finishes or undoes the moves a crash cut short as
// it starts. Every other process leaves them to it and to `doctor --fix`.
export const appEngineLayer = (options: EngineOptions) =>
  Worktrees.resumedMoves.pipe(Layer.provideMerge(engineLayer(options)));

export const doctorLayer = (options: {
  readonly flavor: Flavor;
  readonly open: Store.OpenDatabase;
  readonly nativefs: string;
}) =>
  Doctor.standalone(storeServices(options.open)).pipe(
    Layer.provide(Layer.mergeAll(Git.layer, NativeFs.layer(options.nativefs))),
    // `--fix` prunes and moves worktrees, which a data-folder move holds
    // still.
    Layer.merge(DataDirLock.layer(options.open)),
    Layer.provideMerge(Paths.layer(options.flavor)),
    Layer.provideMerge(
      Layer.mergeAll(
        ProcessTable.layer(options.nativefs),
        Shells.layer(options.nativefs),
      ),
    ),
    Layer.provideMerge(childDefaults),
  );
