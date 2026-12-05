import { join } from "node:path";
import { branchesContract } from "@shigomori/contracts/modules/branches";
import { forwardContract } from "@shigomori/contracts/modules/forward";
import { fsContract } from "@shigomori/contracts/modules/fs";
import { gitContract } from "@shigomori/contracts/modules/git";
import { githubCliContract } from "@shigomori/contracts/modules/githubCli";
import { globalConfigContract } from "@shigomori/contracts/modules/globalConfig";
import { hygieneContract } from "@shigomori/contracts/modules/hygiene";
import { launchersContract } from "@shigomori/contracts/modules/launchers";
import { servedHub } from "@shared/hub/bridgeHandlers";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { mirrorContract } from "@shigomori/contracts/modules/mirror";
import { callFailureOf } from "@shigomori/contracts/errors";
import { messageOf } from "@shigomori/engine/errorDocument";
import { packageScriptsContract } from "@shigomori/contracts/modules/packageScripts";
import { portForwardContract } from "@shigomori/contracts/modules/portForward";
import { portPoolContract } from "@shigomori/contracts/modules/portPool";
import { portsContract } from "@shigomori/contracts/modules/ports";
import { projectsContract } from "@shigomori/contracts/modules/projects";
import { hubContract } from "@shigomori/contracts/modules/hub";
import { runtimeContract } from "@shigomori/contracts/modules/runtime";
import { scriptsContract } from "@shigomori/contracts/modules/scripts";
import { sharedSettingsContract } from "@shigomori/contracts/modules/sharedSettings";
import { sharingContract } from "@shigomori/contracts/modules/sharing";
import { terminalsContract } from "@shigomori/contracts/modules/terminals";
import { cliContract } from "@shigomori/contracts/modules/cli";
import { controlContract } from "@shigomori/contracts/modules/control";
import { guideDriveContract } from "@shigomori/contracts/modules/guide";
import { terrierContract } from "@shigomori/contracts/modules/terrier";
import { agentsContract } from "@shigomori/contracts/modules/agents";
import { shigomoriContract } from "@shigomori/contracts/modules/shigomori";
import { worktreeDataContract } from "@shigomori/contracts/modules/worktreeData";
import { syncContract } from "@shigomori/contracts/modules/sync";
import { updaterContract } from "@shigomori/contracts/modules/updater";
import { villagersContract } from "@shigomori/contracts/modules/villagers";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import { branchesHandlers } from "@host/ipc/modules/branches";
import { forwardHandlers } from "@host/ipc/modules/forward";
import { fsHandlers } from "@host/ipc/modules/fs";
import { gitHandlers } from "@host/ipc/modules/git";
import { githubCliHandlers, githubCliViews } from "@host/ipc/modules/githubCli";
import {
  globalConfigHandlers,
  globalConfigViews,
} from "@host/ipc/modules/globalConfig";
import { hygieneHandlers } from "@host/ipc/modules/hygiene";
import { launchersHandlers, launchersViews } from "@host/ipc/modules/launchers";
import { mirrorHandlers, mirrorViews } from "@host/ipc/modules/mirror";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import { ScriptChanges } from "@host/lib/scripts/ScriptChanges";
import * as HostPushes from "@host/lib/HostPushes";
import {
  packageScriptsHandlers,
  packageScriptsViews,
} from "@host/ipc/modules/packageScripts";
import {
  portForwardHandlers,
  portForwardViews,
} from "@host/ipc/modules/portForward";
import { portPoolHandlers, portPoolViews } from "@host/ipc/modules/portPool";
import { portsViews } from "@host/ipc/modules/ports";
import { projectsHandlers, projectsViews } from "@host/ipc/modules/projects";
import { runtimeHandlers } from "@host/ipc/modules/runtime";
import { scriptsHandlers, scriptsViews } from "@host/ipc/modules/scripts";
import {
  sharedSettingsHandlers,
  sharedSettingsViews,
} from "@host/ipc/modules/sharedSettings";
import { cliHandlers } from "@host/ipc/modules/cli";
import { sharingHandlers, sharingViews } from "@host/ipc/modules/sharing";
import { terminalsHandlers, terminalsViews } from "@host/ipc/modules/terminals";
import { controlHandlers, controlTransfers } from "@host/ipc/modules/control";
import { guideDriveHandlers } from "@host/ipc/modules/guideDrive";
import {
  AccountPeers,
  listDevicesFailure,
  withinAccountRead,
} from "@host/lib/control/AccountPeers";
import { terrierHandlers } from "@host/ipc/modules/terrier";
import { agentsHandlers } from "@host/ipc/modules/agents";
import { shigomoriHandlers, shigomoriViews } from "@host/ipc/modules/shigomori";
import {
  worktreeDataHandlers,
  worktreeDataViews,
} from "@host/ipc/modules/worktreeData";
import { syncHandlers, syncViews } from "@host/ipc/modules/sync";
import { updaterHandlers } from "@host/ipc/modules/updater";
import { villagersHandlers } from "@host/ipc/modules/villagers";
import { worktreesHandlers, worktreesViews } from "@host/ipc/modules/worktrees";
import * as PeerReach from "@host/ipc/PeerReach";
import * as HostRpc from "@host/socket/hostRpc";
import * as MirrorDaemon from "@host/mirror/MirrorDaemon";
import { dataDir } from "@shared/paths";
import { accountIdOf } from "@shared/account/handlers";
import { log } from "@shared/log";
import { account, accountHandlers, deviceCalls } from "./account";
import { hubHandlers, peerAdmissions } from "./wires";

// hubHandlers() throws LayerDownError before the hub starts.
const bridge = Effect.try({ try: hubHandlers, catch: callFailureOf });

const channelsFor = (deviceId: string) => () =>
  Effect.runPromise(hubHandlers().peerChannels(deviceId));

// Reuse the cached peer sessions from invokeOnPeer. A second link would
// displace remote queries because a peer keeps only one link per device.
const peerReachLayer = Layer.effect(
  PeerReach.PeerReach,
  Effect.gen(function* () {
    const runFork = yield* FiberSet.makeRuntime<HostPushes.HostPushes>();
    return PeerReach.make({
      invoke: (deviceId, channel, input) =>
        Effect.flatMap(bridge, (hub) =>
          hub.invokeOnPeer(deviceId, channel, input),
        ),
      onPush: (deviceId, channel, handler) => {
        const fiber = runFork(
          Stream.unwrap(HostPushes.payloads(hubContract, "peerPush")).pipe(
            Stream.filter(
              (push) => push.deviceId === deviceId && push.channel === channel,
            ),
            Stream.runForEach((push) =>
              Effect.sync(() => handler(push.payload)),
            ),
          ),
        );
        return () => fiber.interruptUnsafe();
      },
      channelsFor,
      admissions: peerAdmissions.admissions,
      admits: peerAdmissions.admits,
    });
  }),
);

const CHANGE_WINDOW_MS = 150;
export const mirrorChangesLayer = Layer.effectDiscard(
  Effect.flatMap(MirrorLedger, (ledger) =>
    ledger.watch.pipe(
      Stream.runForEach((list) =>
        HostPushes.push(mirrorContract, "changed", list).pipe(
          Effect.catchDefect((error) =>
            Effect.sync(() =>
              log.warn(
                `[mirror] the changed broadcast goes without its list: ${messageOf(error)}`,
              ),
            ).pipe(
              Effect.andThen(
                HostPushes.push(mirrorContract, "changed", undefined),
              ),
            ),
          ),
        ),
      ),
      Effect.forkScoped,
    ),
  ),
);
export const scriptsChangedLayer = Layer.effectDiscard(
  Effect.flatMap(ScriptChanges, ({ changes }) =>
    changes.pipe(
      Stream.groupedWithin(Infinity, CHANGE_WINDOW_MS),
      Stream.runForEach(() =>
        HostPushes.push(scriptsContract, "changed", undefined),
      ),
      Effect.forkScoped,
    ),
  ),
);
const fileSyncDir = () => join(dataDir(), "file-sync");

export const mirrorDaemonLayer = MirrorDaemon.layer({ dataDir: fileSyncDir });

export const rootServices = Layer.mergeAll(
  peerReachLayer,
  Layer.succeed(
    AccountPeers,
    AccountPeers.of({
      listDevices: withinAccountRead(
        Effect.tryPromise({
          try: async () =>
            accountIdOf(await deviceCalls.account()) === null
              ? []
              : [...(await deviceCalls.listDevices())],
          catch: listDevicesFailure,
        }),
      ),
      setAcceptsCommands: (enabled) =>
        Effect.tryPromise({
          try: async () => account.setAcceptsCommands(enabled, null),
          catch: callFailureOf,
        }),
      directPeers: Effect.sync(() => {
        const status = hubHandlers().status();
        return Object.fromEntries(
          Object.entries(status.peerAcceptsCommands).map(
            ([deviceId, acceptsCommands]) => [
              deviceId,
              {
                acceptsCommands,
                sharesData: status.peerSharesData[deviceId] ?? true,
              },
            ],
          ),
        );
      }),
    }),
  ),
);

const hub = servedHub(hubHandlers);

export const hostHandlers = Layer.mergeAll(
  HostRpc.handlers(hubContract, hub.handlers, hub.views),
  HostRpc.handlers(portForwardContract, portForwardHandlers, portForwardViews),
  HostRpc.handlers(mirrorContract, mirrorHandlers, mirrorViews),
  HostRpc.handlers(projectsContract, projectsHandlers, projectsViews),
  HostRpc.handlers(runtimeContract, runtimeHandlers),
  HostRpc.handlers(branchesContract, branchesHandlers),
  HostRpc.handlers(
    globalConfigContract,
    globalConfigHandlers,
    globalConfigViews,
  ),
  HostRpc.handlers(portPoolContract, portPoolHandlers, portPoolViews),
  HostRpc.handlers(portsContract, {}, portsViews),
  HostRpc.handlers(terrierContract, terrierHandlers),
  HostRpc.handlers(agentsContract, agentsHandlers),
  HostRpc.handlers(launchersContract, launchersHandlers, launchersViews),
  HostRpc.handlers(
    packageScriptsContract,
    packageScriptsHandlers,
    packageScriptsViews,
  ),
  HostRpc.handlers(fsContract, fsHandlers),
  HostRpc.handlers(gitContract, gitHandlers),
  HostRpc.handlers(githubCliContract, githubCliHandlers, githubCliViews),
  HostRpc.handlers(worktreesContract, worktreesHandlers, worktreesViews),
  HostRpc.handlers(hygieneContract, hygieneHandlers),
  HostRpc.handlers(scriptsContract, scriptsHandlers, scriptsViews),
  HostRpc.handlers(terminalsContract, terminalsHandlers, terminalsViews),
  HostRpc.handlers(
    sharedSettingsContract,
    sharedSettingsHandlers,
    sharedSettingsViews,
  ),
  HostRpc.handlers(sharingContract, sharingHandlers, sharingViews),
  HostRpc.handlers(cliContract, cliHandlers),
  HostRpc.handlers(shigomoriContract, shigomoriHandlers, shigomoriViews),
  HostRpc.handlers(
    worktreeDataContract,
    worktreeDataHandlers,
    worktreeDataViews,
  ),
  HostRpc.handlers(syncContract, syncHandlers, syncViews),
  HostRpc.handlers(forwardContract, forwardHandlers),
  HostRpc.handlers(updaterContract, updaterHandlers),
  HostRpc.handlers(villagersContract, villagersHandlers),
);

export const loopbackHandlers = Layer.mergeAll(
  accountHandlers,
  HostRpc.handlers(controlContract, controlHandlers, controlTransfers),
  HostRpc.handlers(guideDriveContract, guideDriveHandlers),
);
