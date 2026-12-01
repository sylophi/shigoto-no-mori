import { messageOf } from "@shigomori/engine/errorDocument";
import {
  isHubRateLimitedError,
  isNoDirectConnectionError,
  isNotSharingError,
} from "@shigomori/contracts/errors";
import { home } from "@shared/paths";
import {
  type ControlDevice,
  ControlError,
  type ControlPeerWorktree,
} from "@shigomori/contracts/modules/control";
import {
  type MirrorSession,
  mirrorContract,
} from "@shigomori/contracts/modules/mirror";
import { projectsContract } from "@shigomori/contracts/modules/projects";
import { runtimeContract } from "@shigomori/contracts/modules/runtime";
import type { SyncCloneInto } from "@shigomori/contracts/modules/sync";
import { cloneIntoOf, moveCloneParent } from "@shared/cloneDestination";
import { tildify } from "@shigomori/contracts/projectPaths";
import { canonicalPath } from "@shigomori/engine/canonicalPath";
import type { DeviceInfo } from "@shigomori/contracts/hubProtocol";
import { PROBE_TIMEOUT_MS } from "@shared/remote/link";
import { answerWithin } from "@shigomori/engine/liveness";
import { isRealBranch, type Project } from "@shigomori/contracts/schemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  type PeerEffects,
  type PeerReach,
  peerEffects,
  peerWorktreesFor,
} from "@host/ipc/PeerReach";
import * as DeviceId from "@host/lib/config/DeviceId";
import * as AccountPeers from "./AccountPeers";
import type { DirectPeer } from "./AccountPeers";
import * as Identity from "@shigomori/engine/Identity";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import {
  listed,
  matchDevices,
  type Named,
  nameOf,
  namesOf,
  peersOf,
  type Running,
} from "./plan";

// The registry is a hub round trip with no clock of its own. One whose limit
// came late (the host stopped) asks again before it says late: a peer that
// answered isn't offline.
const probe = <A, E, R>(asked: Effect.Effect<A, E, R>, late: () => A) =>
  answerWithin(asked, PROBE_TIMEOUT_MS).pipe(
    Effect.flatMap(
      Option.match({ onNone: () => Effect.sync(late), onSome: (exit) => exit }),
    ),
  );

const accountDevices = Effect.flatMap(
  AccountPeers.AccountPeers,
  (account) => account.listDevices,
);

export const roster = Effect.gen(function* () {
  const devices = yield* accountDevices;
  const hereId = yield* DeviceId.current;
  const here = devices.find((device) => device.deviceId === hereId);
  if (here === undefined) return yield* Effect.fail(AccountPeers.signedOut());
  return {
    here: { deviceId: hereId, name: nameOf(here) } as Named,
    peers: peersOf(devices, hereId),
  };
});

// Command access comes first, since a send without a checkout clones one. A
// read leaves the access out, since reads are ungated.
export const standingsOf = (
  devices: DeviceInfo[],
  identity: string | null,
  { grant }: { grant: boolean },
) =>
  Effect.map(projectsOnPeers(devices, { grant }), (held) =>
    held.map((peer) => standingIn(identity, peer)),
  );

// Offline, not sharing, or a refusal stand for the device whatever the repo,
// and leave its projects unread.
const projectsOn = (
  device: DeviceInfo,
  // Undefined when no direct session is established.
  peer: DirectPeer | undefined,
  grant: boolean,
): Effect.Effect<
  { standing: ControlDevice; projects: Project[] | null },
  never,
  PeerReach
> => {
  const base = {
    deviceId: device.deviceId,
    name: nameOf(device),
    platform: device.platform,
  };
  const offline = {
    standing: { ...base, block: "offline" as const },
    projects: null,
  };
  if (peer === undefined) return Effect.succeed(offline);
  if (!peer.sharesData) {
    return Effect.succeed({
      standing: { ...base, block: "not-sharing" as const },
      projects: null,
    });
  }
  return probe(
    peerEffects(projectsContract, device.deviceId).list(),
    () => null,
  ).pipe(
    Effect.map((projects) =>
      projects === null
        ? offline
        : {
            standing:
              grant && peer.acceptsCommands !== true
                ? { ...base, block: "no-grant" as const }
                : base,
            projects: projects.filter(
              (project) => project.pathExists !== false,
            ),
          },
    ),
    // The session dropped since the roster read, the peer stopped sharing, or
    // it refused.
    Effect.catch((error) =>
      Effect.succeed({
        standing: isNoDirectConnectionError(error)
          ? offline.standing
          : isNotSharingError(error)
            ? { ...base, block: "not-sharing" as const }
            : {
                ...base,
                block: "refused" as const,
                refusal: messageOf(error),
              },
        projects: null,
      }),
    ),
  );
};

// Sharing first: a device that isn't sharing serves nothing. A send needs
// command access either way, and a bring needs both.
const standingIn = (
  identity: string | null,
  {
    standing,
    projects,
  }: { standing: ControlDevice; projects: Project[] | null },
): ControlDevice => {
  if (projects === null) return standing;
  // A null identity means this device couldn't tell the repo, not the same
  // unknown repo.
  const held =
    identity === null
      ? undefined
      : projects.find((project) => project.identity === identity);
  if (held !== undefined) return { ...standing, projectId: held.id };
  return standing.block === undefined
    ? { ...standing, block: "no-project" }
    : standing;
};

// With grant, a peer without command access reads as one that can't serve.
export const projectsOnPeers = (
  devices: DeviceInfo[],
  { grant }: { grant: boolean },
) =>
  Effect.flatMap(directPeers, (direct) =>
    Effect.forEach(
      devices,
      (device) => projectsOn(device, direct[device.deviceId], grant),
      { concurrency: "unbounded" },
    ),
  );

// A checkout git can't read has no identity to match on.
export const repoIdentityOf = (project: Project) =>
  Effect.flatMap(Identity.Identity, (identity) =>
    Effect.map(identity.of(project.path), (repo) => repo.identity),
  );

export const candidates = Effect.fnUntraced(function* (
  project: Project,
  query: string | undefined,
  { grant }: { grant: boolean },
) {
  const asked = yield* askedPeers(query);
  const identity = yield* repoIdentityOf(project);
  return {
    identity,
    standings: yield* standingsOf(asked, identity, { grant }),
  };
});

export const askedPeers = Effect.fnUntraced(function* (
  query: string | undefined,
) {
  const { peers } = yield* roster;
  if (peers.length === 0) {
    return yield* Effect.fail(
      new ControlError(
        "no-device",
        "This account has no other device. Sign in to the app on another machine first.",
      ),
    );
  }
  let asked = peers;
  if (query !== undefined) {
    asked = matchDevices(peers, query);
    if (asked.length === 0) {
      return yield* Effect.fail(
        new ControlError(
          "no-device",
          `No device is named "${query}". The account's other devices: ${listed(namesOf(peers))}.`,
        ),
      );
    }
    if (asked.length > 1) {
      return yield* Effect.fail(
        new ControlError(
          "ambiguous-device",
          `"${query}" matches several devices: ${listed(namesOf(asked))}. Name one in full, or pass the start of its id.`,
        ),
      );
    }
  }
  return asked;
});

// The hub's rate limit fails it, so the verb says that rather than that nothing
// is there.
export const registryUnlessRateLimited = probe(accountDevices, () => []).pipe(
  Effect.catchIf(
    (error) => !isHubRateLimitedError(error),
    () => Effect.succeed<DeviceInfo[]>([]),
  ),
);

export const registryOrEmpty = registryUnlessRateLimited.pipe(
  Effect.orElseSucceed((): DeviceInfo[] => []),
);

export type PeerMirror = Running & {
  api: PeerEffects<typeof mirrorContract>;
};

// A peer that does not answer in a probe's time holds nothing this device can
// drive anyway.
export const peerMirrors = (registry: DeviceInfo[]) =>
  Effect.gen(function* () {
    const hereId = yield* DeviceId.current;
    const direct = yield* directPeers;
    const peers = peersOf(registry, hereId).filter(
      (device) => direct[device.deviceId]?.sharesData === true,
    );
    const found = yield* Effect.forEach(
      peers,
      (device) => {
        const api = peerEffects(mirrorContract, device.deviceId);
        return probe(api.list(), () => null).pipe(
          Effect.map((list): PeerMirror[] =>
            list === null
              ? []
              : list.sessions
                  .filter((session) => session.deviceId === hereId)
                  .map((session) => ({
                    deviceId: device.deviceId,
                    session,
                    api,
                  })),
          ),
          Effect.orElseSucceed((): PeerMirror[] => []),
        );
      },
      { concurrency: "unbounded" },
    );
    return found.flat();
  });

export const peerMirrorOf = <E, R>(
  target: { projectId: string; worktreeId: string },
  registry: Effect.Effect<DeviceInfo[], E, R>,
) =>
  Effect.map(Effect.flatMap(registry, peerMirrors), (mirrors) =>
    mirrors.find(
      ({ session }) =>
        session.projectId === target.projectId &&
        session.worktreeId === target.worktreeId,
    ),
  );

export const mirrorOf = (target: { projectId: string; worktreeId: string }) =>
  Effect.map(
    Effect.flatMap(MirrorLedger, (ledger) => ledger.list()),
    ({ sessions }): MirrorSession | undefined =>
      sessions.find(
        (candidate) =>
          candidate.localProjectId === target.projectId &&
          candidate.localWorktreeId === target.worktreeId,
      ),
  );

// One under this home is the same place under the target's. Any other is left
// in the target's spelling: //nas/src typed on Linux is a share on Windows.
export const targetFolder = (typed: string) => {
  const tildified = tildify(canonicalPath(typed), home());
  return tildified.startsWith("~") ? tildified : typed;
};

// Matches the dialogs' default (shared/cloneDestination.ts). A parent under
// this device's home is read as the same path under the target's home.
export const cloneIntoOn = (
  deviceId: string,
  project: Project,
  parent: string | undefined,
) => {
  if (parent !== undefined) {
    return Effect.succeed<SyncCloneInto>(
      cloneIntoOf(targetFolder(parent), project.path),
    );
  }
  return Effect.map(
    Effect.all(
      [
        peerEffects(runtimeContract, deviceId).info(),
        peerEffects(projectsContract, deviceId).list(),
      ],
      { concurrency: 2 },
    ),
    ([info, projects]): SyncCloneInto =>
      cloneIntoOf(
        moveCloneParent({
          sourcePath: project.path,
          sourceHome: home(),
          destinationHome: info.homedir,
          destinationProjects: projects,
        }),
        project.path,
      ),
  );
};

// A blocked-for-commands peer still lists (reads are ungated), so a bring can
// say which device to unblock. A primary is listed: a mirror can take it, and a
// bring says why not.
export const worktreesOn = (standings: ControlDevice[]) =>
  Effect.gen(function* () {
    const unanswered: ControlDevice[] = [];
    const lists = yield* Effect.forEach(
      standings,
      (device) => {
        const { projectId } = device;
        if (projectId === undefined) {
          return Effect.succeed([] as ControlPeerWorktree[]);
        }
        return probe(
          peerWorktreesFor(device.deviceId).list({ projectId }),
          () => null,
        ).pipe(
          Effect.filterOrFail(
            (answer) => answer !== null,
            () => "no answer",
          ),
          Effect.map((answer) =>
            answer
              .filter(
                (worktree) =>
                  !worktree.detached && isRealBranch(worktree.branch),
              )
              .map((worktree): ControlPeerWorktree => ({
                device: { deviceId: device.deviceId, name: device.name },
                projectId,
                worktree,
              })),
          ),
          Effect.catch(() =>
            Effect.sync(() => {
              unanswered.push(device);
              return [] as ControlPeerWorktree[];
            }),
          ),
        );
      },
      { concurrency: "unbounded" },
    );
    return { worktrees: lists.flat(), unanswered };
  });

export const directPeers = Effect.flatMap(
  AccountPeers.AccountPeers,
  (account) => account.directPeers,
);
