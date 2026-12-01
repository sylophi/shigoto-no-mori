import { sessionContract } from "@shigomori/contracts/modules/session";
import { callFailureOf } from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";
import { hostBusy } from "@host/lib/sync/MoveQueue";
import * as Graph from "./graph";
import * as BackgroundFetch from "@host/lib/BackgroundFetch";
import * as PeerDevice from "@host/lib/PeerDevice";
import * as Agents from "@shigomori/engine/Agents";
import { dirname } from "@shigomori/engine/canonicalPath";
import * as HostFacts from "@host/lib/HostFacts";
import * as HostRpc from "@host/socket/hostRpc";
import { deviceCalls } from "./device";
import { noteAcceptsCommands } from "./handlers";
import * as Shell from "@host/lib/Shell";
import * as WtFolder from "@shigomori/engine/WtFolder";
import { asCall, changing } from "@host/lib/Engine";

const onRoot = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: callFailureOf });

export const sessionHandlers = (options: {
  readonly quit: (hurried: boolean) => void;
}) =>
  HostRpc.handlers(sessionContract, {
    acceptsCommands: (accountId) =>
      onRoot(() => noteAcceptsCommands(accountId)),
    account: () => onRoot(deviceCalls.account),
    enroll: (input) => onRoot(() => deviceCalls.enroll(input)),
    signOut: () => onRoot(deviceCalls.signOut),
    listDevices: () => onRoot(deviceCalls.listDevices),
    renameDevice: (input) => onRoot(() => deviceCalls.renameDevice(input)),
    setDeviceData: (input) => onRoot(() => deviceCalls.setDeviceData(input)),
    removeDevice: (deviceId) =>
      onRoot(() => deviceCalls.removeDevice(deviceId)),
    windowFocused: (focused) =>
      Effect.sync(
        () =>
          void Graph.run(
            Effect.map(BackgroundFetch.BackgroundFetch, (fetch) =>
              fetch.setWindowFocused(focused),
            ),
          ).catch(() => {}),
      ),
    wake: () =>
      Effect.sync(
        () =>
          void Graph.run(
            Effect.flatMap(PeerDevice.PeerDevice, (device) => device.wake),
          ).catch(() => {}),
      ),
    busy: () => hostBusy,
    updaterState: (state) =>
      Effect.flatMap(Shell.Shell, (shell) => shell.updater.noteState(state)),
    guideLaunch: (input) =>
      Effect.flatMap(HostFacts.HostFacts, (facts) =>
        Effect.flatMap(Agents.Agents, (agents) =>
          agents.guide({
            ...input,
            source: facts.packaged
              ? { tag: `v${facts.appVersion}` }
              : { checkout: dirname(facts.appPath) },
          }),
        ).pipe(
          Effect.mapError(callFailureOf),
          Effect.catchDefect((defect) => Effect.fail(callFailureOf(defect))),
        ),
      ),
    migrationRetry: () =>
      onRoot(() =>
        Graph.run(
          asCall(
            changing(
              Effect.flatMap(WtFolder.WtFolder, (folder) => folder.retryStuck),
              {},
              "move",
            ),
          ),
        ),
      ),
    quit: ({ hurried }) => Effect.sync(() => options.quit(hurried)),
  });
