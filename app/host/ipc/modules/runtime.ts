import { resolve } from "@shigomori/engine/canonicalPath";
import { samePath } from "@shigomori/contracts/projectPaths";
import { capitalized } from "@shigomori/contracts/words";
import { runtimeContract } from "@shigomori/contracts/modules/runtime";
import type { NukeReport } from "@shigomori/contracts/schemas";
import { type HandlerContext, isRemoteCaller } from "@shared/ipc/transport";
import type { EffectHandlers } from "@shigomori/contracts/types";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { uninstallCliEverything } from "@host/lib/cli/install";
import { messageOf } from "@shigomori/engine/errorDocument";
import * as Agents from "@shigomori/engine/Agents";
import { leftIf, nukeEverything } from "@host/lib/nuke";
import * as Terminals from "@host/lib/terminals/Terminals";
import { moveDataDir, sessionPlace } from "@host/lib/dataDirMove";
import * as Scripts from "@host/lib/Scripts";
import { hostBusy } from "@host/lib/sync/MoveQueue";
import { busyRemoteRefusal } from "@shared/busy";
import { DataDirHolders } from "@host/lib/DataDirHolders";
import * as HostPushes from "@host/lib/HostPushes";
import * as PeerDevice from "@host/lib/PeerDevice";
import * as Shell from "@host/lib/Shell";
import * as Moves from "@host/lib/sync/Moves";
import * as AccountPeers from "@host/lib/control/AccountPeers";
import { nameOf } from "@host/lib/control/plan";
import type { HostServices } from "@host/process/services";
import {
  canonicalDataDirName,
  dataDir,
  dataDirReal,
  dataDirSource,
  defaultDataDir,
  home,
} from "@shared/paths";

class MoveRefusedError extends Schema.TaggedError<MoveRefusedError>()(
  "MoveRefusedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

// A sign-out the service wasn't told of is owed until the device next reaches
// it, which a nuked one never does.
const leftAccount = Effect.map(
  Effect.exit(
    Effect.flatMap(PeerDevice.PeerDevice, (device) => device.signOut),
  ),
  (exit): NukeReport["left"] =>
    Exit.isSuccess(exit) && exit.value
      ? []
      : [
          {
            what: "This device on your account",
            why: Exit.isSuccess(exit)
              ? "The account service couldn't be told this device signed out. Remove it from another device's account page."
              : messageOf(Cause.squash(exit.cause)),
          },
        ],
);

export const nukeHost = Effect.gen(function* () {
  const terminals = yield* Terminals.Terminals;
  return yield* nukeEverything({
    onProgress: (progress) =>
      HostPushes.push(runtimeContract, "nukeProgress", progress),
    killAllScripts: (yield* Scripts.Scripts).stopAll(),
    closeTerminals: terminals.closeEvery,
    holdUpdater: (yield* Shell.Shell).holdUpdater("reset"),
    uninstall: Effect.map(
      Effect.all([
        leftIf(
          "The terminal command and its shell hooks",
          uninstallCliEverything,
        ),
        leftIf(
          "The agent hooks",
          Effect.flatMap(Agents.Agents, (agents) => agents.setHooks([], false)),
        ),
        leftAccount,
      ]),
      (lists) => lists.flat(),
    ),
  });
});

let moveInFlight = false;

// Cap device lookup at 2s so an unreachable hub cannot block the move lock.
const underWayByName = (
  moves: Moves.Moves["Service"],
  account: AccountPeers.AccountPeers["Service"],
) =>
  Effect.gen(function* () {
    const { moving, bringing } = yield* moves.underWay;
    if (bringing.length === 0) return { moving, bringing };
    const devices = yield* account.listDevices.pipe(
      Effect.timeoutOrElse({
        duration: "2 seconds",
        orElse: () => Effect.succeed([]),
      }),
      Effect.orElseSucceed(() => []),
    );
    const named = new Set(
      bringing.map((deviceId) => {
        const device = devices.find((each) => each.deviceId === deviceId);
        return device === undefined ? "another device" : nameOf(device);
      }),
    );
    const names = [...named].toSorted((x, y) =>
      x === "another device" ? 1 : y === "another device" ? -1 : 0,
    );
    const [first = "", ...rest] = names;
    return {
      moving,
      bringing: [capitalized(first), ...rest],
    };
  });

export const runtimeHandlers = {
  // Host facts only. isDev is a client-build fact passed via preload argv.
  info: () =>
    Effect.sync(() => {
      const dir = dataDir();
      return {
        dataDir: dir,
        dataDirReal: dataDirReal(),
        dataDirSource: dataDirSource(),
        // resolve() strips any trailing slash from a hand-edited pointer file.
        atDefaultDataDir: samePath(resolve(dir), defaultDataDir()),
        canonicalDataDirName: canonicalDataDirName(),
        homedir: home(),
      };
    }),

  moveDataDir: ({ parentDir }, ctx) =>
    Effect.gen(function* () {
      const unattended = isRemoteCaller(ctx);
      const shell = yield* Shell.Shell;
      const holders = yield* DataDirHolders;
      const scripts = yield* Scripts.Scripts;
      // Serialize moves so concurrent callers cannot clobber the staged pointer
      // file.
      if (moveInFlight) {
        return yield* new MoveRefusedError({
          reason: "The data folder is already being moved.",
        });
      }
      if (unattended) {
        const refusal = busyRemoteRefusal(yield* hostBusy, "move");
        if (refusal !== null) {
          return yield* new MoveRefusedError({ reason: refusal });
        }
      }
      moveInFlight = true;
      let watchersStopped = false;
      let updaterHeld = false;
      yield* moveDataDir(parentDir, {
        place: yield* sessionPlace,
        killAllScripts: scripts.stopAll(),
        holdUpdater: shell.holdUpdater("move").pipe(
          Effect.tap((installing) =>
            Effect.sync(() => {
              updaterHeld = installing === null;
            }),
          ),
        ),
        movesUnderWay: underWayByName(
          yield* Moves.Moves,
          yield* AccountPeers.AccountPeers,
        ),
        beforeMove: Effect.suspend(() => {
          watchersStopped = true;
          return holders.release;
        }),
      }).pipe(
        Effect.onError((cause) =>
          Effect.suspend(() => {
            if (!watchersStopped) {
              moveInFlight = false;
              return updaterHeld ? shell.resumeUpdater : Effect.void;
            }
            // After releasing watchers and loopback the process cannot continue
            // cleanly, so relaunch or prompt.
            if (unattended) return shell.relaunch;
            return shell.moveFailed(messageOf(Cause.squash(cause)));
          }),
        ),
      );
      // Keep moveInFlight set until restart because initDataDir is a boot-time
      // constant. Local windows call relaunch after receiving the reply. Remote
      // or CLI callers rely on the host.
      if (ctx.windowId === undefined) yield* shell.relaunch;
    }),

  nuke: () => nukeHost,
} satisfies EffectHandlers<
  typeof runtimeContract,
  HandlerContext,
  HostServices
>;
