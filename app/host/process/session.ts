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
import * as Shell from "@host/lib/Shell";

export const sessionHandlers = (options: {
  readonly quit: (hurried: boolean) => void;
}) =>
  HostRpc.handlers(sessionContract, {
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
    quit: ({ hurried }) => Effect.sync(() => options.quit(hurried)),
  });
