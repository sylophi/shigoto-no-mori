// Each op turns names into a transfer request and hands it to the runner a
// dialog's request reaches, with a progress callback that streams back down
// the control wire. A closed socket interrupts the op like a closed window.
// Nothing here moves a byte or touches git itself.
import type { HostServices } from "@host/process/services";
import { type CallFailure, callFailureOf } from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { only } from "@shigomori/contracts/util/only";
import {
  type ControlCloneResult,
  type ControlDevice,
  ControlError,
  type ControlMirror,
  type ControlTransferResult,
  type controlContract,
} from "@shigomori/contracts/modules/control";
import type { SyncTransferResult } from "@shigomori/contracts/modules/sync";
import {
  isMirrorCopyStayed,
  isMirrorStopUnconfirmed,
} from "@shigomori/contracts/modules/mirror";
import type { HandlerContext } from "@shared/ipc/transport";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import { hostCallFailure } from "@host/lib/Engine";
import { messageOf } from "@shigomori/engine/errorDocument";
import {
  type IgnoreSelection,
  presetOfSelection,
  selectionOfPreset,
  setupDefaultFor,
} from "@shigomori/contracts/leaveOutRule";
import { type Project } from "@shigomori/contracts/schemas";
import { projectsContract } from "@shigomori/contracts/modules/projects";
import {
  parseLeaveOutPreset,
  sharedSettingKeys,
  sharedStringSetting,
} from "@shigomori/contracts/sharedSettings";
import { peerEffects, peerWorktree } from "@host/ipc/PeerReach";
import { worktreeIdFromPath } from "@shigomori/engine/worktreeLayout";
import * as DeviceId from "@host/lib/config/DeviceId";
import type { DirectPeer } from "./AccountPeers";
import {
  findProject,
  findProjectAndWorktree,
  listWorktrees,
} from "@host/lib/projects";
import { clonePeerProject } from "@host/lib/sync/cloneFromPeer";
import {
  keyedProgress,
  type MoveProgress,
  MoveRefusedError,
} from "@host/lib/sync/move";
import { transfer } from "@host/lib/sync/transfer";
import * as SharedSettingsStore from "@host/lib/sharedSettings/store";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import { stopMirror as stopMirrorSession } from "@host/mirror/sessions";
import * as Worktrees from "@host/lib/Worktrees";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import {
  BLOCK_REASON,
  blockWords,
  chooseTarget,
  matchDevices,
  mirrorView,
  type Named,
  nameOf,
  namesOf,
  peerMirrorView,
  pickPeerProject,
  pickWorktree,
  type Running,
} from "./plan";
import {
  askedPeers,
  candidates,
  cloneIntoOn,
  directPeers,
  mirrorOf,
  peerMirrorOf,
  peerMirrors,
  projectsOnPeers,
  registryOrEmpty,
  registryUnlessRateLimited,
  repoIdentityOf,
  roster,
  standingsOf,
  targetFolder,
  worktreesOn,
} from "./peers";

type Handler = EffectHandlers<
  typeof controlContract,
  HandlerContext,
  HostServices
>;

type TransferOp<K extends "send" | "bring"> = (
  input: Parameters<ViewHandlers<typeof controlContract, never>[K]>[0],
  progress: MoveProgress,
) => Effect.Effect<ControlTransferResult, CallFailure, HostServices>;

const planned = <A>(decide: () => A) =>
  Effect.try({
    try: decide,
    catch: (error) =>
      error instanceof ControlError
        ? error
        : new ControlError("device-blocked", messageOf(error)),
  });

const pickDevice = (project: Project, query: string | undefined) =>
  Effect.flatMap(
    candidates(project, query, { grant: true }),
    ({ identity, standings }) =>
      Effect.map(
        planned(() => chooseTarget(standings, query)),
        (target) => ({ identity, target }),
      ),
  );

const NO_EXCEPTIONS: ReadonlySet<string> = new Set();

// What the flags ask for, or the project's saved rule.
const askedOf = Effect.fnUntraced(function* (
  identity: string,
  options: Pick<
    Parameters<TransferOp<"send">>[0],
    "mirror" | "leaveOut" | "setup" | "source"
  >,
) {
  const selection: IgnoreSelection =
    options.leaveOut === undefined
      ? selectionOfPreset(
          parseLeaveOutPreset(
            sharedStringSetting(
              yield* SharedSettingsStore.read,
              sharedSettingKeys.leaveOutPreset(identity),
            ),
          ),
        )
      : {
          base: options.leaveOut === "nothing" ? "everything" : "gitignored",
          leftOut: NO_EXCEPTIONS,
          brought: NO_EXCEPTIONS,
        };
  return {
    kind:
      options.mirror === true ? ("mirror" as const) : ("transplant" as const),
    identity,
    rule: presetOfSelection(selection),
    runSetup: options.setup ?? setupDefaultFor(selection),
    ...(options.source === undefined ? {} : { source: options.source }),
  };
});

const answerOf = (
  { crlfScripts: _crlfScripts, ...moved }: SyncTransferResult,
  device: ControlTransferResult["device"],
  copySide: ControlTransferResult["copySide"],
): ControlTransferResult => ({ ...moved, device, copySide });

// A copy that stayed comes back as the caveat: the session is already gone, so
// the stop is the answer.
const stopMirror = <A, E, R>(
  run: Effect.Effect<A, E, R>,
): Effect.Effect<string | undefined, E | ControlError, R> =>
  run.pipe(
    Effect.as(undefined),
    Effect.catch(
      (error): Effect.Effect<string | undefined, E | ControlError> => {
        if (isMirrorStopUnconfirmed(error)) {
          return Effect.fail(
            new ControlError("stop-unconfirmed", messageOf(error)),
          );
        }
        if (!isMirrorCopyStayed(error)) return Effect.fail(error);
        return Effect.succeed(messageOf(error));
      },
    ),
  );

// A second mirror of a mirrored worktree is a question about the first: the
// transfer would only be refused over the branch or folder the copy holds.
const alreadyMirrored = Effect.fnUntraced(function* (
  running: Running,
  device: string | undefined,
) {
  const registry = yield* registryOrEmpty;
  const names = namesOf(registry);
  const { session } = running;
  const ranHere = running.deviceId === (yield* DeviceId.current);
  const view = ranHere
    ? mirrorView(session, names)
    : peerMirrorView(running, names);
  if (device !== undefined) {
    // The same reading of a name a fresh start would make.
    const named = only(matchDevices(registry, device));
    if (named === undefined || named.deviceId !== view.device.deviceId) {
      return yield* Effect.fail(
        new ControlError(
          "device-blocked",
          `This worktree is already mirrored with "${view.device.name}", and a worktree holds one mirror. Stop that one first (sm worktrees unmirror).`,
        ),
      );
    }
  }
  const copy = ranHere
    ? yield* peerWorktree(
        session.deviceId,
        session.projectId,
        session.worktreeId,
      )
    : (yield* listWorktrees(session.projectId)).find(
        (worktree) => worktree.id === session.worktreeId,
      );
  if (copy === undefined) {
    return yield* Effect.fail(
      new ControlError(
        "no-worktree",
        `This worktree is mirrored with "${view.device.name}", but its copy is gone. Stop the mirror (sm worktrees unmirror -f) before starting another.`,
      ),
    );
  }
  return {
    worktree: copy,
    captured: false,
    dirtyApplied: false,
    device: view.device,
    copySide: view.copySide,
    session: session.session,
    alreadyMirrored: true,
  } as ControlTransferResult;
});

function blockOf(peer: DirectPeer | undefined): Pick<ControlDevice, "block"> {
  if (peer === undefined) return { block: "offline" };
  return peer.sharesData ? {} : { block: "not-sharing" };
}

export const devices: Handler["devices"] = ({ projectId }) =>
  Effect.gen(function* () {
    const { here, peers } = yield* roster;
    if (projectId === undefined) {
      const direct = yield* directPeers;
      return {
        thisDevice: here,
        devices: peers.map((device) => ({
          deviceId: device.deviceId,
          name: nameOf(device),
          platform: device.platform,
          ...blockOf(direct[device.deviceId]),
        })),
      };
    }
    const identity = yield* repoIdentityOf(yield* findProject(projectId));
    return {
      thisDevice: here,
      devices: yield* standingsOf(peers, identity, { grant: true }),
    };
  });

export const peerWorktrees: Handler["peerWorktrees"] = ({
  projectId,
  device,
}) =>
  Effect.gen(function* () {
    const project = yield* findProject(projectId);
    const { standings } = yield* candidates(project, device, {
      grant: false,
    });
    const unreachable = standings.filter(
      (standing) => standing.block === "offline",
    );
    // A device asked for by name and not there, or not sharing, is a refusal,
    // not an empty list.
    const blocked = standings.find(
      (standing) =>
        standing.block === "offline" || standing.block === "not-sharing",
    );
    if (device !== undefined && blocked?.block !== undefined) {
      return yield* Effect.fail(
        new ControlError(
          "device-blocked",
          `"${blocked.name}" ${blockWords(blocked)}.`,
        ),
      );
    }
    const { worktrees, unanswered } = yield* worktreesOn(standings);
    return {
      worktrees,
      unreachable: [...unreachable, ...unanswered].map(
        (standing) => standing.name,
      ),
    };
  });

export const send: TransferOp<"send"> = (input, progress) =>
  Effect.gen(function* () {
    const { project, worktree } = yield* findProjectAndWorktree(
      input.projectId,
      input.worktreeId,
    );
    if (input.mirror === true) {
      const own = yield* mirrorOf(input);
      const running =
        own === undefined
          ? yield* peerMirrorOf(input, registryUnlessRateLimited)
          : { deviceId: yield* DeviceId.current, session: own };
      if (running !== undefined) {
        return yield* alreadyMirrored(running, input.device);
      }
    }
    const { identity, target } = yield* pickDevice(project, input.device);
    if (identity === null) {
      return yield* new MoveRefusedError({ reason: "no-identity" });
    }
    const moved = yield* transfer(
      {
        direction: "send",
        deviceId: target.deviceId,
        projectId: project.id,
        worktreeId: worktree.id,
        branch: worktree.branch,
        ...(yield* askedOf(identity, input)),
        ...(target.projectId === undefined
          ? {
              cloneInto: yield* cloneIntoOn(
                target.deviceId,
                project,
                input.cloneInto,
              ),
            }
          : {}),
      },
      progress,
    );
    return answerOf(
      moved,
      { deviceId: target.deviceId, name: target.name },
      "remote",
    );
  }).pipe(Effect.mapError(hostCallFailure));

export const bring: TransferOp<"bring"> = (input, progress) =>
  Effect.gen(function* () {
    const project = yield* findProject(input.projectId);
    const { identity, standings } = yield* candidates(project, input.device, {
      grant: true,
    });
    // A send to such a device would clone the repo there. A bring cannot.
    if (input.device !== undefined && standings[0]?.block === "no-project") {
      return yield* Effect.fail(
        new ControlError(
          "device-blocked",
          `"${standings[0].name}" ${BLOCK_REASON["no-project"]}, so it has nothing to bring.`,
        ),
      );
    }
    if (input.device !== undefined && standings[0]?.block === "not-sharing") {
      return yield* Effect.fail(
        new ControlError(
          "device-blocked",
          `"${standings[0].name}" ${blockWords(standings[0])}.`,
        ),
      );
    }
    const { worktrees, unanswered } = yield* worktreesOn(standings);
    const found = yield* planned(() =>
      pickWorktree(worktrees, input.worktree, [
        ...standings.filter((device) => device.block === "offline"),
        ...unanswered,
      ]),
    );
    const standing = standings.find(
      (device) => device.deviceId === found.device.deviceId,
    );
    if (standing?.block !== undefined) {
      return yield* Effect.fail(
        new ControlError(
          "device-blocked",
          `"${found.device.name}" ${blockWords(standing)}.`,
        ),
      );
    }
    // A mirror can take the primary (as a worktree on mirror/BRANCH here), a
    // bring cannot.
    if (found.worktree.isPrimary && input.mirror !== true) {
      return yield* Effect.fail(
        new ControlError(
          "no-worktree",
          `${found.worktree.name} is "${found.device.name}"'s primary checkout, which can be mirrored but not brought (sm worktrees mirror --from).`,
        ),
      );
    }
    // No device holds a repo this one can't identify, so pickWorktree found
    // none.
    if (identity === null)
      return yield* Effect.die("bring without an identity");
    if (input.mirror === true) {
      const { sessions } = yield* (yield* MirrorLedger).list();
      const own = sessions.find(
        (candidate) =>
          candidate.deviceId === found.device.deviceId &&
          candidate.projectId === found.projectId &&
          candidate.worktreeId === found.worktree.id,
      );
      const running =
        own === undefined
          ? (yield* Effect.flatMap(
              registryUnlessRateLimited,
              peerMirrors,
            )).find(
              ({ deviceId, session }) =>
                deviceId === found.device.deviceId &&
                session.localProjectId === found.projectId &&
                session.localWorktreeId === found.worktree.id,
            )
          : { deviceId: yield* DeviceId.current, session: own };
      if (running !== undefined) {
        return yield* alreadyMirrored(running, undefined);
      }
    }
    const moved = yield* transfer(
      {
        direction: "pull",
        deviceId: found.device.deviceId,
        projectId: found.projectId,
        worktreeId: found.worktree.id,
        branch: found.worktree.branch,
        ...(yield* askedOf(identity, input)),
      },
      progress,
    );
    return answerOf(moved, found.device, "local");
  }).pipe(Effect.mapError(hostCallFailure));

export const clone = (
  input: Parameters<ViewHandlers<typeof controlContract, never>["clone"]>[0],
  progress: MoveProgress,
): Effect.Effect<ControlCloneResult, CallFailure, HostServices> =>
  Effect.gen(function* () {
    if ("projectId" in input) {
      const project = yield* findProject(input.projectId);
      const { target } = yield* pickDevice(project, input.device);
      if (target.projectId !== undefined) {
        return yield* Effect.fail(
          new ControlError(
            "device-blocked",
            `"${target.name}" already has ${project.name}.`,
          ),
        );
      }
      const cloned = yield* peerEffects(
        projectsContract,
        target.deviceId,
      ).cloneFromDevice({
        deviceId: yield* DeviceId.current,
        projectId: project.id,
        ...(input.cloneInto === undefined
          ? {}
          : { parentDir: targetFolder(input.cloneInto) }),
      });
      return {
        ...cloned,
        device: { deviceId: target.deviceId, name: target.name },
      };
    }
    const held = yield* projectsOnPeers(yield* askedPeers(input.device), {
      grant: true,
    });
    const { device, project } = yield* planned(() =>
      pickPeerProject(held, input.project),
    );
    const cloned = yield* clonePeerProject(
      device.deviceId,
      project,
      input.cloneInto,
      keyedProgress(progress, worktreeIdFromPath(project.path)),
    );
    return {
      ...cloned,
      device: { deviceId: device.deviceId, name: device.name },
    };
  }).pipe(Effect.mapError(hostCallFailure));

// One registry read serves the peer scan and the names.
export const mirrors: Handler["mirrors"] = () =>
  Effect.gen(function* () {
    const [{ daemon, daemonFailure, sessions }, registry] = yield* Effect.all(
      [
        Effect.flatMap(MirrorLedger, (ledger) => ledger.list()),
        registryOrEmpty,
      ],
      { concurrency: 2 },
    );
    const afar = yield* peerMirrors(registry);
    const names = namesOf(registry);
    return {
      daemon,
      daemonFailure: daemonFailure ?? "",
      mirrors: [
        ...sessions.map((session) => mirrorView(session, names)),
        ...afar.map((mirror) => peerMirrorView(mirror, names)),
      ],
    };
  });

// The registry is read beside the stop, not after it, since the names are only
// for the answer.
export const mirrorStop = (({ force, ...target }) =>
  Effect.gen(function* () {
    const registry = yield* Effect.forkChild(registryUnlessRateLimited);
    const answer = (
      mirror: (names: Named[]) => ControlMirror,
      copyStayed: string | undefined,
    ) =>
      Effect.map(
        Fiber.join(registry).pipe(Effect.orElseSucceed(() => [])),
        (registered) => ({
          mirror: mirror(namesOf(registered)),
          ...(copyStayed === undefined ? {} : { copyStayed }),
        }),
      );
    const own = yield* mirrorOf(target);
    if (own !== undefined) {
      const copyStayed = yield* stopMirror(
        stopMirrorSession(own.session, force === true),
      );
      return yield* answer((names) => mirrorView(own, names), copyStayed);
    }
    const afar = yield* peerMirrorOf(target, Fiber.join(registry));
    if (afar === undefined) {
      return yield* callFailureOf(
        new ControlError("no-mirror", "That worktree isn't mirrored."),
      );
    }
    const head = Effect.flatMap(
      findProjectAndWorktree(target.projectId, target.worktreeId),
      (located) =>
        Effect.flatMap(EngineWorktrees.Worktrees, (worktrees) =>
          worktrees.head(located),
        ),
    ).pipe(Effect.mapError(hostCallFailure));
    const before = force === true ? undefined : yield* head;
    const unmoved = (now: typeof before) =>
      now?.branch === before?.branch && now?.tip === before?.tip;
    let copyStayed = yield* stopMirror(
      afar.api.stop({ session: afar.session.session, force }),
    );
    // The peer removes the copy here through this device's switches, which may
    // have gone off since. The session is gone either way, so this device's own
    // forced delete finishes the stop, unless a commit since kept the copy.
    // Forced, it takes only a worktree a mirror landed.
    if (
      copyStayed !== undefined &&
      (before === undefined || unmoved(yield* head))
    ) {
      const removed = yield* (yield* Worktrees.Worktrees)
        .remove({
          projectId: target.projectId,
          worktreeId: target.worktreeId,
          force: true,
          expectHead: before,
          mirrorCopy: force,
        })
        .pipe(
          Effect.catchTag("NotMirrorCopyError", () =>
            Effect.succeed({ ok: false }),
          ),
        );
      if (removed.ok) copyStayed = undefined;
    }
    return yield* answer((names) => peerMirrorView(afar, names), copyStayed);
  })) satisfies Handler["mirrorStop"];
