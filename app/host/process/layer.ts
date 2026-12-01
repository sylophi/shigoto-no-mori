import { updaterContract } from "@shigomori/contracts/modules/updater";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as DeviceId from "@host/lib/config/DeviceId";
import * as HostAccount from "@host/lib/HostAccount";
import * as HostPushes from "@host/lib/HostPushes";
import { DataDirHolders } from "@host/lib/DataDirHolders";
import * as HostRpc from "@host/socket/hostRpc";
import * as Loopback from "@host/socket/Loopback";
import * as ProjectSettingsSync from "@host/lib/sharedSettings/projectSettings";
import * as SharedSettingsStore from "@host/lib/sharedSettings/store";
import * as Scripts from "@host/lib/Scripts";
import * as Engine from "@host/lib/Engine";
import * as StoreChanges from "@host/lib/storeChanges";
import * as EngineStoreChanges from "@shigomori/engine/StoreChanges";
import { Holders } from "@shigomori/engine/Holders";
import { MirrorsOnDelete } from "@shigomori/engine/MirrorsOnDelete";
import { mirrorsOnDelete } from "@host/mirror/onDelete";
import * as Shell from "@host/lib/Shell";
import * as CliShell from "@host/lib/cli/shell";
import * as GithubCli from "@host/lib/githubCli/GithubCli";
import * as PullRequestMaps from "@host/lib/githubCli/PullRequestMaps";
import * as Views from "@host/lib/Views";
import * as Ports from "@host/lib/Ports";
import * as ScriptRuns from "@host/lib/scripts/ScriptRuns";
import * as ProcessTrees from "@host/lib/scripts/ProcessTrees";
import * as ScriptChanges from "@host/lib/scripts/ScriptChanges";
import * as Terminals from "@host/lib/terminals/Terminals";
import { terminalStart, terminalWorktrees } from "@host/ipc/scriptRun";
import * as Villagers from "@host/lib/VillagerData";
import * as Worktrees from "@host/lib/Worktrees";
import * as GitWatcher from "@host/lib/GitWatcher";
import * as BackgroundFetch from "@host/lib/BackgroundFetch";
import { repairCli } from "@host/lib/cli/install";
import * as OrphanSweep from "@host/lib/scripts/OrphanSweep";
import * as Moves from "@host/lib/sync/Moves";
import * as MoveQueue from "@host/lib/sync/MoveQueue";
import * as FileSyncRunner from "@host/fileSync/runner";
import * as MirrorGateway from "@host/mirror/MirrorGateway";
import * as MirrorEngineLayer from "@host/mirror/MirrorEngineLayer";
import * as MirrorLedger from "@host/mirror/MirrorLedger";
import * as PeerRemovals from "@host/mirror/peerRemovals";
import * as ScratchIndex from "@host/mirror/ScratchIndex";
import * as PortForwards from "@host/portForward/PortForwards";
import * as Sharing from "@host/lib/Sharing";
import {
  hostHandlers,
  loopbackHandlers,
  mirrorChangesLayer,
  mirrorDaemonChangesLayer,
  mirrorDaemonLayer,
  rootServices,
  scriptsChangedLayer,
} from "./handlers";
import {
  deviceLinkLayer,
  followDeviceAccount,
  followDeviceSettings,
  loopbackLayer,
  peerDeviceLayer,
  remotePlanesLayer,
} from "./wires";
import { onQuit, starts } from "@shared/lifetimes";
import * as Migration from "@shigomori/engine/Migration";
import { hostFacts } from "./facts";
import * as Graph from "./graph";
import * as MigrationShell from "./migration";

const logged = <A, R>(
  name: string,
  layer: Layer.Layer<A, never, R>,
): Layer.Layer<never, never, R> =>
  layer.pipe(
    Layer.catchCause((cause) =>
      Layer.effectDiscard(
        Effect.logError(`[boot] ${name} failed to start:`, Cause.squash(cause)),
      ),
    ),
  );

const gitWatcher = logged("the git watcher", GitWatcher.layer);

const remotePlanes = logged("the device hub", remotePlanesLayer);

const mirrors = MirrorEngineLayer.layer.pipe(
  Layer.provideMerge(mirrorDaemonChangesLayer),
  Layer.provideMerge(mirrorDaemonLayer),
  Layer.provideMerge(MirrorGateway.layer),
);

// Refuse new scripts at quit start so none spawn after the final reap.
const scriptGate = onQuit(
  "the script gate",
  Effect.flatMap(Scripts.Scripts, (it) => it.refuseNew),
);

const dataDirHolders = Layer.effect(
  DataDirHolders,
  Effect.gen(function* () {
    const store = yield* EngineStoreChanges.StoreChanges;
    const shell = yield* Shell.Shell;
    const loopback = yield* Loopback.Loopback;
    return DataDirHolders.of({
      release: store.release.pipe(
        Effect.andThen(shell.stopUpdaterBridge),
        Effect.andThen(loopback.unpublish),
      ),
    });
  }),
);

const updaterStates = Layer.effectDiscard(
  Effect.gen(function* () {
    const pushes = yield* HostPushes.HostPushes;
    const states = yield* (yield* Shell.Shell).updater.states;
    yield* states.pipe(
      Stream.runForEach((state) =>
        pushes.publish(updaterContract, "state", state),
      ),
      Effect.forkScoped,
    );
  }),
);

const cachedAnswers = Layer.mergeAll(
  PullRequestMaps.layer.pipe(Layer.provideMerge(GithubCli.layer)),
  CliShell.layer,
  Ports.layer,
);

const foundation = (
  engine: Parameters<typeof Engine.layer>[0],
  migration: Migration.Migration["Service"],
) =>
  cachedAnswers.pipe(
    Layer.provideMerge(Villagers.deviceLayer),
    Layer.provideMerge(ScratchIndex.layer),
    Layer.provideMerge(Views.layer),
    Layer.provideMerge(Layer.effect(MirrorsOnDelete, mirrorsOnDelete("both"))),
    Layer.provideMerge(MirrorLedger.layer),
    Layer.provideMerge(updaterStates),
    Layer.provideMerge(rootServices),
    Layer.provideMerge(HostPushes.layer),
    Layer.provideMerge(EngineStoreChanges.layer),
    Layer.provideMerge(DeviceId.layer),
    Layer.provideMerge(HostAccount.layer),
    Layer.provideMerge(Engine.layer(engine)),
    // Provided from outside so a failed graph startup can still report
    // migration state.
    Layer.provideMerge(MigrationShell.tellShell),
    Layer.provideMerge(Layer.succeed(Migration.Migration, migration)),
  );

const scriptsAndFoundation = (options: {
  readonly hurried: () => boolean;
  readonly engine: Parameters<typeof Engine.layer>[0];
  readonly migration: Migration.Migration["Service"];
}) =>
  FileSyncRunner.layer.pipe(
    Layer.provideMerge(
      Scripts.layer({ hurried: options.hurried, env: () => process.env }),
    ),
    // Claims leftover script records before any new script spawns, then reaps
    // in the background.
    Layer.provideMerge(OrphanSweep.layer),
    // Closes terminals holding a worktree before deletes or moves on Windows.
    Layer.provideMerge(
      Layer.effect(
        Holders,
        Effect.map(Terminals.Terminals, (terminals) =>
          Holders.of({ release: terminals.closeOf }),
        ),
      ),
    ),
    Layer.provideMerge(
      Terminals.layer({
        start: terminalStart,
        worktrees: terminalWorktrees,
      }),
    ),
    Layer.provideMerge(scriptsChangedLayer),
    Layer.provideMerge(ScriptChanges.layer),
    Layer.provideMerge(ScriptRuns.layer),
    Layer.provideMerge(ProcessTrees.layer(options.engine.nativefs)),
    Layer.provideMerge(foundation(options.engine, options.migration)),
  );

const onGraph = (handlers: HostRpc.HandlerLayer) =>
  handlers.pipe(
    Layer.provide(Layer.succeed(HostRpc.HostGraph, Graph.services)),
  );

const served = onGraph(hostHandlers);

// Built bottom-up, so shutdown runs top-down.
export const layer = (options: {
  readonly hurried: () => boolean;
  readonly engine: Parameters<typeof Engine.layer>[0];
  readonly migration: Migration.Migration["Service"];
  readonly loopback: HostRpc.HandlerLayer;
}) =>
  // Topmost so in-flight queued moves roll back on quit while dependencies are
  // still up.
  MoveQueue.layer.pipe(Layer.provideMerge(below(options)));

const device = followDeviceAccount.pipe(
  Layer.provideMerge(followDeviceSettings),
  Layer.provideMerge(peerDeviceLayer),
  Layer.provideMerge(deviceLinkLayer.pipe(Layer.provide(served))),
  Layer.provideMerge(Sharing.layer),
);

const below = (options: Parameters<typeof layer>[0]) =>
  dataDirHolders.pipe(
    Layer.provideMerge(scriptGate),
    // Above remotePlanes so best-effort port-forward closes still have sockets
    // during quit.
    Layer.provideMerge(PortForwards.layer),
    // Unpublishes its address first on quit so CLI calls see not-running
    // instead of a closing socket.
    Layer.provideMerge(
      loopbackLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            served,
            onGraph(Layer.mergeAll(loopbackHandlers, options.loopback)),
          ),
        ),
      ),
    ),
    Layer.provideMerge(PeerRemovals.layer),
    Layer.provideMerge(Worktrees.layer),
    Layer.provideMerge(mirrorChangesLayer),
    Layer.provideMerge(mirrors),
    Layer.provideMerge(remotePlanes),
    Layer.provideMerge(device),
    Layer.provideMerge(logged("the store's changes", StoreChanges.layer)),
    Layer.provideMerge(gitWatcher),
    Layer.provideMerge(BackgroundFetch.layer),
    Layer.provideMerge(
      starts("the CLI repair", () => void repairCli(hostFacts())),
    ),
    Layer.provideMerge(
      logged("the synced project settings", ProjectSettingsSync.layer),
    ),
    Layer.provideMerge(SharedSettingsStore.layer),
    Layer.provideMerge(Moves.layer),
    Layer.provideMerge(scriptsAndFoundation(options)),
  );
