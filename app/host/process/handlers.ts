import { accountIdOf } from "@shared/account/handlers";
import { join } from "node:path";
import { accountContract } from "@shigomori/contracts/modules/account";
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
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import * as Schedule from "effect/Schedule";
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
import { launchersHandlers } from "@host/ipc/modules/launchers";
import { mirrorHandlers, mirrorViews } from "@host/ipc/modules/mirror";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import { MirrorEngine } from "@host/mirror/MirrorEngine";
import { ScriptChanges } from "@host/lib/scripts/ScriptChanges";
import * as HostPushes from "@host/lib/HostPushes";
import { packageScriptsHandlers } from "@host/ipc/modules/packageScripts";
import { portForwardHandlers } from "@host/ipc/modules/portForward";
import * as PortForwards from "@host/portForward/PortForwards";
import { portPoolHandlers } from "@host/ipc/modules/portPool";
import { portsHandlers, portsViews } from "@host/ipc/modules/ports";
import { projectsHandlers, projectsViews } from "@host/ipc/modules/projects";
import { runtimeHandlers } from "@host/ipc/modules/runtime";
import { scriptsHandlers, scriptsViews } from "@host/ipc/modules/scripts";
import {
  sharedSettingsHandlers,
  sharedSettingsViews,
} from "@host/ipc/modules/sharedSettings";
import * as SharedSettingsStore from "@host/lib/sharedSettings/store";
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
import { shigomoriHandlers } from "@host/ipc/modules/shigomori";
import { worktreeDataHandlers } from "@host/ipc/modules/worktreeData";
import { syncHandlers, syncViews } from "@host/ipc/modules/sync";
import { updaterHandlers } from "@host/ipc/modules/updater";
import { villagersHandlers } from "@host/ipc/modules/villagers";
import { worktreesHandlers, worktreesViews } from "@host/ipc/modules/worktrees";
import * as PeerReach from "@host/ipc/PeerReach";
import * as HostRpc from "@host/socket/hostRpc";
import * as MirrorDaemon from "@host/mirror/MirrorDaemon";
import { dataDir } from "@shared/paths";
import type { AccountState } from "@colibrii/sdk";
import { profileFile } from "@shared/account/profileFile";
import { type AccountFacts, HostAccount } from "@host/lib/HostAccount";
import { acceptsPeerCommands } from "./account";
import { deviceCalls } from "./device";
import { hostFacts } from "./facts";
import { hubHandlers, peerAdmissions } from "./wires";
import { log, warnOnFailure } from "@shared/log";
import * as Graph from "./graph";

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
      Effect.catchDefect((defect) => Effect.fail(defect)),
      Effect.tapError((error) =>
        Effect.sync(() =>
          log.warn(
            `[mirror] the changed push lost its picture: ${messageOf(error)}`,
          ),
        ),
      ),
      Effect.retry(
        Schedule.min([
          Schedule.exponential("1 second"),
          Schedule.spaced("1 minute"),
        ]),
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

export const mirrorDaemonChangesLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const ledger = yield* MirrorLedger;
    yield* (yield* MirrorDaemon.MirrorDaemon).changes.pipe(
      Stream.runForEach(() => Effect.sync(ledger.changed)),
      Effect.forkScoped,
    );
  }),
);

function teardownStep(what: string, run: () => unknown): Promise<void> {
  return warnOnFailure(`[account] ${what} failed`, run);
}

async function applyAccount(next: AccountFacts | null): Promise<void> {
  const previous = await Graph.run(
    Effect.flatMap(HostAccount, (account) => account.set(next)),
  );
  const leaving =
    previous.facts !== null &&
    (next === null || next.accountId !== previous.facts.accountId);
  const first = !previous.reported;
  if (leaving) {
    await stopPortForwardsTo(() => false);
    await teardownStep("the mirror sweep", () =>
      Graph.run(Effect.flatMap(MirrorEngine, (engine) => engine.leaveAccount)),
    );
  }
  if (!first && previous.facts?.acceptsCommands !== next?.acceptsCommands) {
    await Graph.run(
      HostPushes.push(
        accountContract,
        "commandAccessChanged",
        acceptsPeerCommands(),
      ),
    );
  }
  if (leaving) {
    await teardownStep("dropping the shared settings", () =>
      Graph.run(SharedSettingsStore.clear),
    );
  }
}

let reportedAccount: string | null | undefined;
let switchFor: string | null = null;

const applyNow = (): Promise<void> =>
  reportedAccount === undefined
    ? Promise.resolve()
    : applyAccount(
        reportedAccount === null
          ? null
          : {
              accountId: reportedAccount,
              acceptsCommands: switchFor === reportedAccount,
            },
      );

export function noteDeviceAccount(state: AccountState): Promise<void> {
  // Pre-Colibrii installs boot signed out while waiting to re-enroll. Keep
  // account unknown so mirror sweep does not terminate existing sessions before
  // sign-in.
  if (
    reportedAccount === undefined &&
    Predicate.isTagged(state, "SignedOut") &&
    !state.removed &&
    profileFile(hostFacts().userDataPath).enrolledBefore()
  ) {
    return Promise.resolve();
  }
  const next = accountIdOf(state);
  if (next === reportedAccount) return Promise.resolve();
  reportedAccount = next;
  return applyNow();
}

export function noteAcceptsCommands(accountId: string | null): Promise<void> {
  if (accountId === switchFor) return Promise.resolve();
  switchFor = accountId;
  return applyNow();
}

let lastMembership = new Set<string>();

const endWithDeparted = (stillOn: (deviceId: string) => boolean): void => {
  void Graph.run(
    Effect.flatMap(MirrorLedger, (ledger) =>
      ledger.endMirrorsWithPeers(
        stillOn,
        "The other device left the account. The copy stays as a worktree.",
      ),
    ),
  ).catch(() => {});
  // Forwards follow account membership rather than live presence so sleeping
  // peers keep them.
  void stopPortForwardsTo(stillOn);
};

export function noteAccountDevices(deviceIds: ReadonlyArray<string>): void {
  // Deduplicate because device lists refresh on every window focus.
  const onAccount = new Set(deviceIds);
  const same =
    onAccount.size === lastMembership.size &&
    [...onAccount].every((id) => lastMembership.has(id));
  if (same) return;
  lastMembership = onAccount;
  endWithDeparted((deviceId) => onAccount.has(deviceId));
}

export function noteDeviceRemoved(removed: string): void {
  lastMembership.delete(removed);
  endWithDeparted((deviceId) => deviceId !== removed);
}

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

const stopPortForwardsTo = (
  keep: (deviceId: string) => boolean,
): Promise<void> =>
  Graph.runIfUp(
    Effect.flatMap(PortForwards.PortForwards, (engine) =>
      engine.stopForwardsTo(keep),
    ),
  );

const hub = servedHub(hubHandlers);

export const hostHandlers = Layer.mergeAll(
  HostRpc.handlers(hubContract, hub.handlers, hub.views),
  HostRpc.handlers(portForwardContract, portForwardHandlers),
  HostRpc.handlers(mirrorContract, mirrorHandlers, mirrorViews),
  HostRpc.handlers(projectsContract, projectsHandlers, projectsViews),
  HostRpc.handlers(runtimeContract, runtimeHandlers),
  HostRpc.handlers(branchesContract, branchesHandlers),
  HostRpc.handlers(
    globalConfigContract,
    globalConfigHandlers,
    globalConfigViews,
  ),
  HostRpc.handlers(portPoolContract, portPoolHandlers),
  HostRpc.handlers(portsContract, portsHandlers, portsViews),
  HostRpc.handlers(terrierContract, terrierHandlers),
  HostRpc.handlers(agentsContract, agentsHandlers),
  HostRpc.handlers(launchersContract, launchersHandlers),
  HostRpc.handlers(packageScriptsContract, packageScriptsHandlers),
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
  HostRpc.handlers(shigomoriContract, shigomoriHandlers),
  HostRpc.handlers(worktreeDataContract, worktreeDataHandlers),
  HostRpc.handlers(syncContract, syncHandlers, syncViews),
  HostRpc.handlers(forwardContract, forwardHandlers),
  HostRpc.handlers(updaterContract, updaterHandlers),
  HostRpc.handlers(villagersContract, villagersHandlers),
);

export const loopbackHandlers = Layer.mergeAll(
  HostRpc.handlers(controlContract, controlHandlers, controlTransfers),
  HostRpc.handlers(guideDriveContract, guideDriveHandlers),
);
