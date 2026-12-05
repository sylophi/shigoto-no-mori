// Each answers through what a proof last stood in, so a proof swaps a peer
// or the engine between its checks.
import { join } from "@shigomori/engine/canonicalPath";
import * as Effect from "effect/Effect";
import { RemoteCallError } from "@shigomori/contracts/errors";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as AccountPeers from "../../host/lib/control/AccountPeers.ts";
import * as DeviceId from "../../host/lib/config/DeviceId.ts";
import { DataDirHolders } from "../../host/lib/DataDirHolders.ts";
import * as HostFacts from "../../host/lib/HostFacts.ts";
import * as PeerDevice from "../../host/lib/PeerDevice.ts";
import { unconfiguredDevice } from "../../shared/hub/inertDevice.ts";
import * as Registry from "@shigomori/engine/Registry";
import * as Shell from "../../host/lib/Shell.ts";
import * as PeerReach from "../../host/ipc/PeerReach.ts";
import { MirrorEngine } from "../../host/mirror/MirrorEngine.ts";
import * as PortForwards from "../../host/portForward/PortForwards.ts";
import { inertMirrorImpl } from "./mirrorFakes.mts";

const notHere = () => Promise.reject(new Error("not in this check"));

let peers = PeerReach.make({
  invoke: () => Effect.fail(new RemoteCallError({ text: "not in this check" })),
  watch: () => Stream.fail(new RemoteCallError({ text: "not in this check" })),
  channelsFor: () => notHere,
});
export const standInPeers = (
  reach: Parameters<typeof PeerReach.make>[0],
): void => {
  peers = PeerReach.make(reach);
};

let mirror = inertMirrorImpl();
export const standInMirror = (engine: MirrorEngine["Service"]): void => {
  mirror = engine;
};

type AccountReads = Pick<
  AccountPeers.AccountPeers["Service"],
  "listDevices" | "directPeers"
>;
let account: AccountReads = {
  listDevices: Effect.succeed([]),
  directPeers: Effect.succeed({}),
};
export const standInAccount = (next: AccountReads): void => {
  account = next;
};

let deviceId: string | undefined;
export const standInDeviceId = (id: string): void => {
  deviceId = id;
};

const standIns = Layer.mergeAll(
  Layer.succeed(
    PeerReach.PeerReach,
    PeerReach.PeerReach.of({
      calls: (contract, id) => peers.calls(contract, id),
      watch: (id, channel, input) => peers.watch(id, channel, input),
      channels: (id) => peers.channels(id),
      admissions: Stream.suspend(() => peers.admissions),
      admits: (id) => peers.admits(id),
    }),
  ),
  Layer.succeed(
    MirrorEngine,
    MirrorEngine.of({
      status: Effect.suspend(() => mirror.status),
      failure: Effect.suspend(() => mirror.failure),
      sessions: Effect.suspend(() => mirror.sessions),
      fresh: Effect.suspend(() => mirror.fresh),
      create: (input) => mirror.create(input),
      recreate: (session, input) => mirror.recreate(session, input),
      terminate: (session) => mirror.terminate(session),
      pause: (session) => mirror.pause(session),
      resume: (session) => mirror.resume(session),
      gitStatus: (session) => mirror.gitStatus(session),
      refreshGit: (session) => mirror.refreshGit(session),
      copyHead: (session) => mirror.copyHead(session),
      history: (id) => mirror.history(id),
      noteEvent: (id, kind, detail) => mirror.noteEvent(id, kind, detail),
      forgetHistory: (id) => mirror.forgetHistory(id),
      moveHistory: (from, to) => mirror.moveHistory(from, to),
      leaveAccount: Effect.suspend(() => mirror.leaveAccount),
    }),
  ),
  Layer.succeed(
    AccountPeers.AccountPeers,
    AccountPeers.AccountPeers.of({
      listDevices: Effect.suspend(() => account.listDevices),
      setAcceptsCommands: () => Effect.void,
      directPeers: Effect.suspend(() => account.directPeers),
    }),
  ),
  Layer.effect(
    DeviceId.DeviceId,
    Effect.map(
      Effect.flatMap(Registry.Registry, (registry) => registry.deviceId),
      (stored) =>
        DeviceId.DeviceId.of({
          get id() {
            return deviceId ?? stored;
          },
        }),
    ),
  ),
  Layer.succeed(
    HostFacts.HostFacts,
    HostFacts.HostFacts.of({
      packaged: false,
      appPath: join(import.meta.dirname, "..", ".."),
      resourcesPath: "",
      appVersion: "0.0.0",
      userDataPath: "",
      logsPath: "",
      rendererOrigin: "",
      flavor: "dev",
    }),
  ),
  Layer.succeed(
    Shell.Shell,
    Shell.Shell.of({
      relaunch: Effect.void,
      moveFailed: () => Effect.void,
      updater: {
        check: Effect.void,
        install: () => Effect.void,
        update: () => Effect.void,
        state: Effect.succeed({ kind: "idle" }),
        noteState: () => Effect.void,
        states: Effect.succeed(Stream.never),
      },
      holdUpdater: () => Effect.succeed(null),
      resumeUpdater: Effect.void,
      stopUpdaterBridge: Effect.void,
      migration: () => Effect.void,
      guide: () => Effect.die(new Error("not in this check")),
      account: () => Effect.void,
      deviceStoreKey: Effect.succeed(null),
      keepReachable: Effect.succeed(null),
      setKeepReachable: () => Effect.void,
    }),
  ),
  Layer.succeed(DataDirHolders, DataDirHolders.of({ release: Effect.void })),
  Layer.succeed(PeerDevice.PeerDevice, unconfiguredDevice),
);

export const layer = PortForwards.layer.pipe(Layer.provideMerge(standIns));
