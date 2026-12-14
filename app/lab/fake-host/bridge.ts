// The fake host's page api, served from fixtures.ts. Channels no fixture
// handler covers fall back to schema-derived stubs.
import { normalizeRemoteUrl } from "@shigomori/contracts/predicates/remoteUrl";
import {
  callFailureOf,
  errorMessageOf,
  ModuleOutdatedError,
  NotSharingError,
  type OutdatedSide,
  RemoteCallError,
  UnknownProjectError,
  UnknownWorktreeError,
} from "@shigomori/contracts/errors";
import type { OutdatedModules } from "@shigomori/contracts/link";
import type * as Types from "effect/Types";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import type { DeviceInfo } from "@shigomori/contracts/hubProtocol";
import type { ChannelHandlers } from "@shigomori/contracts/types";
import type { AllContractModule } from "@shigomori/contracts/allModules";
import { worktreePathFor } from "@shigomori/contracts/git/worktreeLayout";
import {
  pullRequestStackFor,
  stackCleanupFor,
  trunkOf,
} from "@shigomori/contracts/pullRequestStack";
import { mergeWorktreePorts } from "@shared/ports/mergeWorktreePorts";
import {
  type EndedScript,
  isManagedWorktree,
  type Project,
  type RunningScript,
  type ScriptFeedEvent,
  type SharedSettingsDoc,
  type PackageScriptsResult,
  type ShigomoriWorktreeData,
  type Worktree,
  patchedPorts,
} from "@shigomori/contracts/schemas";
import { cloneFolderName } from "@shared/cloneUrl";
import { symlinksRefusal } from "@shared/pullCollision";
import { cloneIntoOf, moveCloneParent } from "@shared/cloneDestination";
import {
  createSharedSettingsCopy,
  EMPTY_SHARED_SETTINGS,
  sharedSettingKeys,
} from "@shigomori/contracts/sharedSettings";
import {
  type ContractScope,
  inputOf,
  outputOf,
  scopeOf,
} from "@shigomori/contracts/contract";
import { WEB_PLATFORM } from "@shigomori/contracts/platform";
import type { HubStatus } from "@shigomori/contracts/modules/hub";
import type { ShellIntegrationStatus } from "@shigomori/contracts/modules/cli";
import type {
  AgentHarnessStatus,
  UpdaterState,
} from "@shigomori/contracts/schemas";
import {
  MIRROR_HISTORY_LIMIT,
  MIRROR_STATUS_WORDS,
  summarizeIgnores,
} from "@shigomori/contracts/modules/mirror";
import {
  pullBringsIgnoredFiles,
  queuedMoveKey,
  type SyncPullProgress,
  type SyncQueuedMove,
  type SyncQueueMovePayload,
} from "@shigomori/contracts/modules/sync";
import { asEvents } from "@shared/transferEvents";
import {
  resolveIgnores,
  selectionOfPreset,
} from "@shigomori/contracts/leaveOutRule";
import type { PortForwardSummary } from "@shigomori/contracts/modules/portForward";
import {
  pullLandingBranch,
  pullWorktreeName,
} from "@shigomori/contracts/git/branches";
import type {
  MirrorEvent,
  MirrorServing,
  MirrorSession,
} from "@shigomori/contracts/modules/mirror";
import type { Link } from "@shared/ipc/transport";
import { BLOCKED } from "@shared/hub/directPlane";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ClientLinks } from "@/lib/runtime/ClientLinks";
import { disposeWithPage, startClientNow } from "@/lib/runtime/client";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { pushFanOut } from "@shared/remote/rpcTransport";
import {
  FAKE_PULL_REQUEST_OPTIONS,
  FAKE_REPO_MERGE_CONFIG,
  fakeCreatePullRequest,
  fakeClosePullRequest,
  fakeDisableAutoMerge,
  fakeMergePullRequest,
  fakePullRequestCompare,
  fakeEditPullRequest,
  fakePullRequestDetail,
  fakePullRequestDraft,
  fakePullRequests,
} from "@shigomori/ui/fixtures/pullRequestFixtures.ts";
import { createFakeChanges } from "@shigomori/ui/fixtures/changesFixtures.ts";
import { COMMIT_PATCH } from "@shigomori/ui/fixtures/patches.ts";
import {
  fakeDiskUsage,
  fakeHygiene,
} from "@shigomori/ui/fixtures/tidyFixtures.ts";
import {
  FAKE_TREE,
  fakeBlob,
  fakeFile,
} from "@shigomori/ui/fixtures/filesFixtures.ts";
import { invokeIndexFor } from "../../web/ipc/localRegistrar";
import { NO_STRUCTURAL_STUB, stubValueFor } from "../../web/ipc/stubDefaults";
import {
  type DeviceForest,
  type FakeDisk,
  FAKE_ACCOUNT_ID,
  FAKE_APP_VERSION,
  LOCAL_DEVICE_ID,
  MINI_ID,
  MACBOOK_ID,
  WORK_IMAC_ID,
  accountDevices,
  forests,
  fakeCarryOverCandidates,
  fakeCommitDescriptions,
  fakeCustomPorts,
  fakeDisks,
  fakeGlobalConfig,
  fakeReleases,
  fakeListeningPorts,
  fakePoolPorts,
  fakeRemoteUrls,
  fakeOpenTerminals,
  fakeRunningScripts,
  fakeStashes,
  addLiveEdgeRuns,
  repoDescriptionFor,
  COMMIT_AUTHOR,
  type FakeWorktree,
  worktree as worktreeFixture,
} from "@shigomori/ui/fixtures/fixtures.ts";
import { endpointState } from "@shigomori/ui/fixtures/mirrorFixtures.ts";
import {
  FAKE_DETECTED,
  FAKE_LAUNCHERS,
  FAKE_WINDOWS_DETECTED,
  FAKE_WINDOWS_LAUNCHERS,
  fakeAgentHarnesses,
  fakeCliStatus,
  fakeShellStatus,
  fakeWindowsShellStatus,
} from "@shigomori/ui/fixtures/settingsFixtures.ts";
import {
  expandHome,
  isWindowsPath,
  lastSegment,
  normalizeForSubmit,
} from "@shigomori/contracts/projectPaths";
import { devicePaths } from "@shigomori/ui/lib/devicePaths.ts";
import { villagerHandlersFor } from "./villagerData";
import { pose, storedClientConfig } from "./pose";

const FAKE_TERMINAL_TOOLS: ReadonlySet<string> = new Set([
  "app:claude-code",
  "app:neovim",
  "app:lazygit",
]);

// A contracts-valid worktree id (12 hex), stable per seed.
function worktreeIdOf(seed: string): string {
  const half = (offset: number) => {
    let hash = offset;
    for (let i = 0; i < seed.length; i++) {
      hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619) >>> 0;
    }
    return (hash & 0xffffff).toString(16).padStart(6, "0");
  };
  return half(2166136261) + half(84696351);
}

export type FixtureHandlers = Partial<ChannelHandlers<AllContractModule>>;

interface FakeHostControls {
  setPeer(deviceId: string, state: "connected" | "online" | "offline"): void;
  setSocket(phase: HubStatus["socket"]): void;
  setMirrorConflicts(roots: string[]): void;
  worktree(
    deviceId: string,
    action: "add" | "update" | "remove",
    name: string,
    options?: {
      projectId?: string;
      changedCount?: number;
      fields?: Partial<Worktree>;
    },
  ): void;
  emitClient: FixtureWire["emit"];
  emitHost: FixtureWire["emit"];
  setPatch(patch: string): void;
  setLatency(ms: number): void;
  navigate?: (to: string) => void;
}

declare global {
  interface Window {
    fakeHost?: FakeHostControls;
  }
}

type FixtureWire = {
  link: Link;
  answer: (
    channel: string,
    input: unknown,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  touch: () => void;
  emit: (channel: string, payload: unknown) => void;
};

function createFixtureWire(
  scope: ContractScope,
  handlersFor: (emit: FixtureWire["emit"]) => FixtureHandlers,
  ownView?: (
    channel: string,
    input: unknown,
  ) => Stream.Stream<unknown, unknown> | undefined,
): FixtureWire {
  const fanOut = pushFanOut();
  const index = invokeIndexFor(scope, true);
  const moved = new Set<() => Promise<void>>();
  const touch = () =>
    Promise.all([...moved].map((reread) => reread())).then(() => undefined);
  const emit: FixtureWire["emit"] = (channel, payload) => {
    fanOut.emit(channel, payload);
    void touch();
  };
  // Indexed by channel name, which loses the input type. The parse below
  // restores it.
  const handlers = handlersFor(emit) as Record<
    string,
    ((input: unknown, signal?: AbortSignal) => unknown) | undefined
  >;
  const answer = async (
    channel: string,
    input: unknown,
    signal?: AbortSignal,
  ) => {
    const call = index.get(channel);
    if (call === undefined) {
      throw new Error(`[fake-host] no contract entry for ${channel}`);
    }
    if (fakeLatency > 0) await sleep(fakeLatency);
    const handler = handlers[channel];
    if (handler !== undefined) {
      // Copied as the real wire's serializing does: a cached answer that is the
      // same object as the next one would never look changed.
      return structuredClone(
        await handler(Schema.decodeUnknownSync(inputOf(call))(input), signal),
      );
    }
    const stub = stubValueFor(outputOf(call), { fabricateArms: true });
    if (stub === NO_STRUCTURAL_STUB) {
      throw new Error(`[fake-host] no stub for ${channel}`);
    }
    return stub;
  };
  return {
    link: {
      // A call may move the fixture world, so the views read again before it
      // answers, as the host's do.
      call: (channel, input) =>
        Effect.callback<unknown, unknown>((resume, signal) => {
          answer(channel, input, signal).then(
            (value) => touch().then(() => resume(Effect.succeed(value))),
            (error: unknown) => resume(Effect.fail(error)),
          );
        }),
      view: (channel, input) => {
        const own = ownView?.(channel, input);
        if (own !== undefined) return own;
        const colon = channel.indexOf(":");
        const module = channel.slice(0, colon);
        const watched = channel.slice(colon + 1).replace(/^watch/, "");
        const query =
          handlers[channel] === undefined
            ? [
                `${module}:${watched.charAt(0).toLowerCase()}${watched.slice(1)}`,
                `${module}:list`,
                `${module}:read`,
              ].find(
                (candidate) => candidate !== channel && index.has(candidate),
              )
            : channel;
        if (query === undefined) {
          return Stream.die(
            new Error(`[fake-host] no fixture serves ${channel}`),
          );
        }
        return Stream.callback<unknown>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const reread = () =>
                answer(query, input).then(
                  (value) => void Queue.offerUnsafe(queue, value),
                  (error: unknown) =>
                    void Queue.failCauseUnsafe(queue, Cause.die(error)),
                );
              moved.add(reread);
              void reread();
              return reread;
            }),
            (reread) => Effect.sync(() => moved.delete(reread)),
          ),
        ).pipe(
          Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
        );
      },
      pushes: fanOut.pushes,
    },
    answer,
    touch,
    emit,
  };
}

function sharedSettingsHandlersFor(
  deviceId: string,
  emit: FixtureWire["emit"],
) {
  let doc: SharedSettingsDoc = EMPTY_SHARED_SETTINGS;
  const copy = createSharedSettingsCopy(
    {
      read: () => doc,
      transact: (next) => {
        doc = next(doc) ?? doc;
      },
    },
    {
      deviceId: () => deviceId,
      announce: (moved) => emit("sharedSettings:changed", moved),
    },
  );
  return {
    "sharedSettings:read": () => copy.read(),
    "sharedSettings:set": ({ key, value }) => copy.set(key, value),
    "sharedSettings:merge": ({ doc: incoming }) => copy.merge(incoming),
  } satisfies FixtureHandlers;
}

const onWindows = (disk: FakeDisk) => isWindowsPath(disk.home);

function resolveOnDisk(disk: FakeDisk, typed: string): string {
  return normalizeForSubmit(
    expandHome(disk.home, devicePaths(disk.home).read(typed)),
  );
}

function isRepoOnDisk(disk: FakeDisk, path: string): boolean {
  const cut = path.lastIndexOf("/");
  return (disk.dirs[path.slice(0, cut) || "/"] ?? []).some(
    (entry) => entry.name === path.slice(cut + 1) && entry.isGitRepo,
  );
}

function registerProject(
  disk: FakeDisk,
  forest: DeviceForest,
  path: string,
  identity: string | null = null,
): Project {
  if (!isRepoOnDisk(disk, path)) {
    throw new Error(`${path} is not a git repository`);
  }
  if (forest.projects.some((project) => project.path === path)) {
    throw new Error(`${path} is already registered`);
  }
  const name = path.slice(path.lastIndexOf("/") + 1);
  const project: Project = {
    id: `fake_${forest.projects.length}_${name}`,
    name,
    path,
    pathExists: true,
    identity,
    lastUsed: Date.now(),
    recentCount: 0,
  };
  forest.projects.push(project);
  forest.worktrees[project.id] = [
    worktreeFixture({
      id: worktreeIdOf(`${project.id} main`),
      projectId: project.id,
      name,
      branch: "main",
      path,
      isPrimary: true,
    }),
  ];
  return project;
}

function hostHandlersFor(
  forest: DeviceForest,
  emit: FixtureWire["emit"],
): FixtureHandlers {
  const disk = fakeDisks[forest.deviceId] ?? { home: "/Users/rin", dirs: {} };
  mirrorWires.set(forest.deviceId, emit);
  const worktreeData = new Map<string, ShigomoriWorktreeData>(
    Object.entries(fakeCustomPorts).map(([id, ports]) => [id, { ports }]),
  );
  let scriptArrangement: Pick<
    PackageScriptsResult,
    "sort" | "order" | "launchRow"
  > = { sort: "manifest", order: [], launchRow: [] };
  const allWorktrees = () => Object.values(forest.worktrees).flat();
  let agentHarnesses = fakeAgentHarnesses(disk.home);
  let shellStatus = onWindows(disk)
    ? fakeWindowsShellStatus(disk.home)
    : fakeShellStatus(disk.home);
  const findWorktree = (worktreeId: string) =>
    allWorktrees().find((worktree) => worktree.id === worktreeId);
  const changes = createFakeChanges(findWorktree);
  const openFakeTerminal = (projectId: string, worktreeId: string) => {
    const terminalId = `t-${Date.now().toString(36)}`;
    fakeOpenTerminals[forest.deviceId] = [
      ...(fakeOpenTerminals[forest.deviceId] ?? []),
      {
        terminalId,
        projectId,
        worktreeId,
        openedAt: Date.now(),
        busy: false,
        syntax: onWindows(disk) ? "powershell" : "posix",
      },
    ];
    return terminalId;
  };
  const syncAfter =
    (move: (worktree: FakeWorktree) => void) =>
    async (
      { worktreeId }: { worktreeId: string },
      signal?: AbortSignal,
    ): Promise<Worktree> => {
      await sleep(700);
      signal?.throwIfAborted();
      const worktree = findWorktree(worktreeId);
      if (!worktree) throw new UnknownWorktreeError({ worktreeId });
      move(worktree);
      return worktree;
    };
  const branchesOf = () => [
    "main",
    ...allWorktrees()
      .filter((worktree) => !worktree.isPrimary && !worktree.detached)
      .map((worktree) => worktree.branch),
  ];
  const updaterState = (): UpdaterState => {
    const updating = updatingDevices.has(forest.deviceId);
    return stagedUpdates.has(forest.deviceId)
      ? {
          kind: "ready",
          version: FAKE_UPDATE_VERSION,
          releaseDate: null,
          updating,
        }
      : downloadingUpdates.has(forest.deviceId)
        ? { kind: "downloading", version: FAKE_UPDATE_VERSION, updating }
        : { kind: "idle" };
  };
  const restartIntoUpdate = () => {
    const { deviceId } = forest;
    stagedUpdates.add(deviceId);
    updatingDevices.add(deviceId);
    emit("updater:state", updaterState());
    if (!WEB_SHELL && deviceId === LOCAL_DEVICE_ID) return;
    const presence = directSessions.has(deviceId)
      ? "connected"
      : roster.has(deviceId)
        ? "online"
        : "offline";
    setTimeout(() => window.fakeHost?.setPeer(deviceId, "offline"), 1_000);
    setTimeout(() => {
      stagedUpdates.delete(deviceId);
      updatingDevices.delete(deviceId);
      updatedDevices.add(deviceId);
      outdatedPeers.delete(deviceId);
      coreOutdatedPeers.delete(deviceId);
      window.fakeHost?.setPeer(deviceId, presence);
      emit("updater:state", updaterState());
    }, 5_000);
  };
  const sharedSettings = sharedSettingsHandlersFor(forest.deviceId, emit);
  return {
    ...sharedSettings,
    ...villagerHandlersFor(),
    "shigomori:syncSettings": ({ projectId, on }) => {
      const identity = forest.projects.find(
        (project) => project.id === projectId,
      )?.identity;
      if (identity != null) {
        sharedSettings["sharedSettings:set"]({
          key: sharedSettingKeys.projectSettingsSync(identity),
          value: on ? true : null,
        });
      }
    },
    "projects:list": () => forest.projects,
    "projects:add": ({ path }) =>
      registerProject(disk, forest, resolveOnDisk(disk, path)),
    "projects:clone": async (
      { url, parentDir, name },
      signal?: AbortSignal,
    ) => {
      const folder = name ?? cloneFolderName(url) ?? "repo";
      const parent = resolveOnDisk(disk, parentDir);
      const entries = disk.dirs[parent];
      if (entries === undefined) throw new Error(`${parent} is not a folder`);
      if (entries.some((entry) => entry.name === folder)) {
        throw new Error(`${parent}/${folder} already exists`);
      }
      const steps = [
        ["remote", 10],
        ["receiving", 40],
        ["resolving", 10],
        ["checkout", 10],
      ] as const;
      for (const [step, ticks] of steps) {
        for (let tick = 0; tick <= ticks; tick += 1) {
          if (signal?.aborted) throw new Error("The clone was interrupted");
          const percent = Math.round((tick / ticks) * 100);
          emit("projects:cloneProgress", {
            parentDir,
            name: folder,
            progress: {
              step,
              percent,
              ...(step === "receiving"
                ? { bytes: Math.round(percent * 4_812_000) }
                : {}),
            },
          });
          await sleep(120);
        }
      }
      entries.push({ name: folder, isGitRepo: true });
      const identity =
        Object.entries(fakeRemoteUrls).find(
          ([, known]) => normalizeRemoteUrl(known) === normalizeRemoteUrl(url),
        )?.[0] ?? `remote:${normalizeRemoteUrl(url)}`;
      return registerProject(disk, forest, `${parent}/${folder}`, identity);
    },
    "projects:create": async ({ parentDir, name }) => {
      await sleep(600);
      const parent = resolveOnDisk(disk, parentDir);
      const entries = disk.dirs[parent];
      if (entries === undefined) throw new Error(`${parent} is not a folder`);
      if (entries.some((entry) => entry.name === name)) {
        throw new Error(`${parent}/${name} already exists`);
      }
      entries.push({ name, isGitRepo: true });
      return registerProject(disk, forest, `${parent}/${name}`);
    },
    "projects:relocate": ({ id, path }) => {
      const resolved = resolveOnDisk(disk, path);
      if (!isRepoOnDisk(disk, resolved)) {
        throw new Error(`${resolved} is not a git repository`);
      }
      const taken = forest.projects.find((entry) => entry.path === resolved);
      if (taken !== undefined) {
        throw new Error(`${resolved} is already registered as ${taken.name}`);
      }
      const at = forest.projects.findIndex((entry) => entry.id === id);
      const before = forest.projects[at];
      if (before === undefined)
        throw new UnknownProjectError({ projectId: id });
      // New objects: the query cache holds the old ones, and an edit in place
      // would read as nothing changed.
      const project = {
        ...before,
        name: resolved.slice(resolved.lastIndexOf("/") + 1),
        path: resolved,
        pathExists: true,
      };
      forest.projects[at] = project;
      const worktrees = forest.worktrees[id] ?? [];
      const primary = worktrees.findIndex((worktree) => worktree.isPrimary);
      const primaryRow = worktrees[primary];
      if (primaryRow !== undefined) {
        worktrees[primary] = {
          ...primaryRow,
          name: project.name,
          path: resolved,
        };
      }
      return project;
    },
    "projects:remoteImage": () =>
      `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" rx="12" fill="#7fb069"/></svg>')}`,
    "projects:cloneFromDevice": async ({ deviceId, projectId, parentDir }) => {
      const totalBytes = 186_000_000;
      for (let tick = 0; tick <= 40; tick += 1) {
        emit("projects:cloneFromDeviceProgress", {
          deviceId,
          projectId,
          step: "clone",
          bytes: Math.round((tick / 40) * totalBytes),
          totalBytes,
        });
        await sleep(120);
      }
      const source = forests[deviceId]?.projects.find(
        (project) => project.id === projectId,
      );
      if (source === undefined) {
        throw new Error("That project is no longer on the other device.");
      }
      const into = cloneIntoOf(
        parentDir ??
          moveCloneParent({
            sourcePath: source.path,
            sourceHome: fakeDisks[deviceId]?.home,
            destinationHome: disk.home,
            destinationProjects: forest.projects,
          }),
        source.path,
      );
      const parent = resolveOnDisk(disk, into.parentDir);
      const entries = (disk.dirs[parent] ??= []);
      if (entries.some((entry) => entry.name === into.name)) {
        throw new Error(`${parent}/${into.name} already exists`);
      }
      entries.push({ name: into.name, isGitRepo: true });
      return {
        project: registerProject(
          disk,
          forest,
          `${parent}/${into.name}`,
          source.identity ?? null,
        ),
        settings: { copied: true },
      };
    },
    "runtime:info": () => ({
      dataDir: `${disk.home}/.sm`,
      dataDirSource: "default",
      atDefaultDataDir: true,
      canonicalDataDirName: ".sm",
      homedir: disk.home,
    }),
    "fs:listDirectory": ({ path }) => {
      const resolved = resolveOnDisk(disk, path);
      const entries = disk.dirs[resolved];
      if (entries === undefined) {
        throw new Error(
          `ENOENT: no such file or directory, scandir '${resolved}'`,
        );
      }
      return { path: resolved, entries };
    },
    "fs:listVolumes": () => disk.volumes ?? [],
    "fs:isGitRepo": ({ path }) => isRepoOnDisk(disk, resolveOnDisk(disk, path)),
    "projects:whereabouts": async ({ projectId }) => {
      await sleep(900);
      const project = forest.projects.find((entry) => entry.id === projectId);
      if (project === undefined) throw new UnknownProjectError({ projectId });
      return Object.entries(disk.dirs).flatMap(([folder, entries]) =>
        entries
          .filter((entry) => entry.isGitRepo && entry.name === project.name)
          .map((entry) => `${folder}/${entry.name}`)
          .filter((path) =>
            forest.projects.every((entry) => entry.path !== path),
          ),
      );
    },
    "fs:scanForGitRepos": async ({ path }) => {
      await sleep(900);
      const root = resolveOnDisk(disk, path);
      return Object.entries(disk.dirs).flatMap(([folder, entries]) =>
        folder === root || folder.startsWith(`${root}/`)
          ? entries
              .filter((entry) => entry.isGitRepo)
              .map((entry) => `${folder}/${entry.name}`)
          : [],
      );
    },
    "projects:watchDefaultBranch": () => "main",
    "projects:watchBranches": () => ({
      local: branchesOf(),
      remote: ["origin/main"],
    }),
    "projects:pickWorktreeName": () => "tender-tanuki",
    "projects:icon": () => null,
    "projects:carryOverListing": () => fakeCarryOverCandidates,
    "worktrees:list": ({ projectId }) => forest.worktrees[projectId] ?? [],
    "hygiene:list": ({ projectId }) =>
      (forest.worktrees[projectId] ?? []).map(fakeHygiene),
    "hygiene:diskUsage": ({ worktreeId }) => {
      const linked = allWorktrees().filter((worktree) => !worktree.isPrimary);
      const index = linked.findIndex((worktree) => worktree.id === worktreeId);
      const worktree = linked[index];
      if (worktree === undefined) throw new Error("Worktree not found.");
      return fakeDiskUsage(worktree, index);
    },
    "worktrees:relocationPlan": ({ projectId, layout, customPath }) => {
      const project = forest.projects.find(({ id }) => id === projectId);
      if (project === undefined) return [];
      const inputs = {
        layout,
        projectPath: project.path,
        customPath,
        dataDir: `${disk.home}/.sm`,
        canonicalDataDirName: ".sm",
        homedir: disk.home,
        onProjectDrive: false,
      };
      return (forest.worktrees[projectId] ?? [])
        .filter(isManagedWorktree)
        .map((worktree) => {
          const destination = worktreePathFor(inputs, worktree.name);
          return {
            worktreeId: worktree.id,
            destination,
            inPlace: destination === worktree.path,
          };
        });
    },
    "worktrees:idleAgents": ({ worktreeId }) => {
      const worktree = findWorktree(worktreeId);
      if (!worktree) throw new Error("Unknown worktree");
      worktree.agentWorking = false;
      worktree.agentSessions = worktree.agentSessions?.map((session) => ({
        ...session,
        state: "idle",
        at: Date.now(),
      }));
      return worktree;
    },
    "worktrees:unbindAgent": ({ worktreeId, harness, session }) => {
      const worktree = findWorktree(worktreeId);
      if (!worktree) throw new Error("Unknown worktree");
      worktree.agentSessions = worktree.agentSessions?.filter(
        (s) => s.harness !== harness || s.session !== session,
      );
      worktree.agentWorking =
        worktree.agentSessions?.some((s) => s.state === "working") ?? false;
      return worktree;
    },
    "worktrees:setBase": ({ worktreeId, base }) => {
      const worktree = findWorktree(worktreeId);
      if (!worktree) throw new Error("Unknown worktree");
      const branch = base?.replace(/^origin\//, "");
      worktree.base =
        branch === undefined || branch === worktree.primaryBranch
          ? undefined
          : { ref: base ?? branch, branch };
      return worktree;
    },
    "worktrees:resumeAgent": ({ projectId, worktreeId }) => ({
      terminalId: openFakeTerminal(projectId, worktreeId),
    }),
    "worktrees:describe": ({ worktreeId, title, description }) => {
      const worktree = findWorktree(worktreeId);
      if (!worktree) throw new Error("Unknown worktree");
      const edit = { title, body: description };
      if (fakeEditPullRequest(worktree.projectId, worktree.branch, edit)) {
        return worktree;
      }
      if (title !== undefined) worktree.title = title || undefined;
      if (description !== undefined) {
        worktree.description = description || undefined;
      }
      return worktree;
    },
    "agents:status": () => agentHarnesses,
    "cli:status": () =>
      fakeCliStatus(disk.home, onWindows(disk) ? "launcher" : "link"),
    "cli:shellStatus": () => shellStatus,
    "cli:shellInstall": () => (shellStatus = setShellHooks(shellStatus, true)),
    "cli:shellUninstall": () =>
      (shellStatus = setShellHooks(shellStatus, false)),
    "agents:setHooks": async ({ harness, install }) => {
      await sleep(400);
      agentHarnesses = setHooks(
        agentHarnesses,
        harness,
        install ? "installed" : "missing",
      );
      return agentHarnesses;
    },
    "worktrees:create": ({ projectId, worktreeName, branchName }) => {
      const name = worktreeName ?? "tender-tanuki";
      const created = worktreeFixture({
        id: `c0ffee${String(Date.now()).slice(-6)}`,
        projectId,
        name,
        branch: branchName ?? name,
        path: `${forest.projects.find((p) => p.id === projectId)?.path ?? "/tmp"}/../worktrees/${name}`,
        hasUpstream: false,
      });
      (forest.worktrees[projectId] ??= []).push(created);
      return { worktree: created };
    },
    "worktrees:delete": ({ projectId, worktreeId }) => {
      forest.worktrees[projectId] = (forest.worktrees[projectId] ?? []).filter(
        (w) => w.id !== worktreeId,
      );
      return { ok: true };
    },
    "worktrees:deleteStack": ({ projectId, worktreeId }) => {
      const rows = forest.worktrees[projectId] ?? [];
      const own = rows.find((w) => w.id === worktreeId);
      const stack =
        own &&
        pullRequestStackFor(
          fakePullRequests(projectId),
          own.branch,
          trunkOf(rows),
        );
      const cleanup = stack ? stackCleanupFor(stack, rows) : null;
      if (!cleanup) {
        const branch = own?.branch ?? "";
        throw new Error(
          `No pull request found for branch ${branch}, so no stack to clean up`,
        );
      }
      const removed = cleanup.worktrees.map((w) => w.id);
      forest.worktrees[projectId] = rows.filter((w) => !removed.includes(w.id));
      return { ok: true, removed };
    },
    "worktrees:rename": ({ projectId, worktreeId, name }) => {
      const rows = forest.worktrees[projectId] ?? [];
      const row = rows.find((w) => w.id === worktreeId);
      if (!row) throw new Error("That worktree is gone.");
      if (rows.some((w) => w.id !== worktreeId && w.name === name)) {
        throw new Error(
          `A worktree folder named "${name}" already exists in this project.`,
        );
      }
      const renamed = {
        ...row,
        id: worktreeIdOf(`${worktreeId}/${name}`),
        name,
        path: `${row.path.slice(0, row.path.lastIndexOf("/"))}/${name}`,
      };
      forest.worktrees[projectId] = rows.map((w) =>
        w.id === worktreeId ? renamed : w,
      );
      return renamed;
    },
    "worktrees:listCommits": ({ worktreeId, skip }) =>
      skip > 0 ? [] : (findWorktree(worktreeId)?.recentCommits ?? []),
    "worktrees:watchFileDiff": ({ worktreeId, paths }) =>
      changes.fileDiff(worktreeId, paths),
    "worktrees:readFile": ({ path }) => fakeFile(path),
    "worktrees:readBlob": ({ oid }) => fakeBlob(oid),
    "worktrees:watchChangeStatus": ({ worktreeId }) =>
      changes.status(worktreeId),
    "worktrees:commit": ({ worktreeId, summary, paths, hunks, amend }) =>
      changes.commit(worktreeId, { summary, paths, hunks, amend }),
    "worktrees:discardChanges": ({ worktreeId, paths }) =>
      changes.discard(worktreeId, paths),
    "worktrees:push": syncAfter(pushed),
    "worktrees:publish": syncAfter((w) => {
      w.hasUpstream = true;
      pushed(w);
    }),
    "worktrees:pull": syncAfter((w) => {
      w.behind = 0;
    }),
    "worktrees:pullAndPush": syncAfter(evened),
    "worktrees:pushForce": syncAfter(evened),
    "worktrees:overwrite": syncAfter(evened),
    "worktrees:commitDiff": () => fakePatch,
    "worktrees:watchBranchDiff": () => fakePatch,
    "worktrees:watchBranchHistory": ({ worktreeId }) => {
      const w = findWorktree(worktreeId);
      return {
        commits: w?.recentCommits ?? [],
        more: false,
        base:
          w && !w.isPrimary
            ? { ref: w.primaryRef ?? "origin/main", hash: "a1b2c3d" }
            : null,
        upstream: w?.hasUpstream ? `origin/${w.branch}` : null,
        unpushed: (w?.recentCommits ?? [])
          .slice(0, w?.ahead ?? 0)
          .map((c) => c.hash),
        incoming: [],
        incomingMore: false,
        upstreamFork: null,
        merges: [],
      };
    },
    "worktrees:watchStashes": ({ worktreeId }) => fakeStashes[worktreeId] ?? [],
    "worktrees:stashDiff": () => fakePatch,
    "worktrees:watchOperation": () => ({
      operation: null,
      continuable: false,
      conflicted: 0,
      rebasing: null,
    }),
    "worktrees:watchFileHunks": ({ worktreeId, path }) =>
      changes.hunks(worktreeId, path),
    "worktrees:commitMessage": ({ worktreeId, hash }) => ({
      summary:
        findWorktree(worktreeId)?.recentCommits.find((c) => c.hash === hash)
          ?.subject ?? "",
      description: fakeCommitDescriptions[hash] ?? "",
    }),
    "worktrees:commitAuthorEmail": () => COMMIT_AUTHOR.email,
    "githubCli:commitLogin": () => COMMIT_AUTHOR.login,
    "worktreeData:read": ({ worktreeId }) =>
      worktreeData.get(worktreeId) ?? null,
    "worktreeData:patchPorts": ({ worktreeId, ...patch }) => {
      const stored = worktreeData.get(worktreeId);
      worktreeData.set(worktreeId, {
        ...stored,
        ports: patchedPorts(stored?.ports ?? [], patch),
      });
    },
    "ports:watch": ({ worktreeId }) => ({
      ports: mergeWorktreePorts(
        fakePoolPorts[worktreeId] ?? [],
        worktreeData.get(worktreeId)?.ports ?? [],
      ).map((entry) =>
        Object.assign(entry, { listening: fakeListeningPorts.has(entry.port) }),
      ),
    }),
    "shigomori:read": () => ({
      defaultBranch: "main",
      scripts: { setup: "pnpm install" },
      carryOver: [
        { path: ".env.local", mode: "copy" },
        { path: ".claude/settings.local.json", mode: "symlink" },
      ],
      launchers: [],
    }),
    "portPool:isActive": () => true,
    "sharing:watch": () => !notSharing.has(forest.deviceId),
    "sharing:set": (on) => {
      if (on) notSharing.delete(forest.deviceId);
      else notSharing.add(forest.deviceId);
      emit("sharing:changed", on);
    },
    "globalConfig:watch": () => fakeGlobalConfig,
    "globalConfig:writeDeviceSettings": () => undefined,
    "updater:get": updaterState,
    "updater:check": () => undefined,
    "updater:install": () => restartIntoUpdate(),
    "updater:update": () => {
      if (stagedUpdates.has(forest.deviceId)) {
        restartIntoUpdate();
        return;
      }
      downloadingUpdates.add(forest.deviceId);
      updatingDevices.add(forest.deviceId);
      emit("updater:state", updaterState());
      setTimeout(() => {
        downloadingUpdates.delete(forest.deviceId);
        restartIntoUpdate();
      }, 4_000);
    },
    "launchers:detect": () =>
      onWindows(disk) ? [...FAKE_WINDOWS_DETECTED] : [...FAKE_DETECTED],
    "launchers:launch": ({ projectId, worktreeId, launcherId }) =>
      FAKE_TERMINAL_TOOLS.has(launcherId)
        ? { terminalId: openFakeTerminal(projectId, worktreeId) }
        : {},
    "launchers:openFile": () => ({}),
    "launchers:watchForProject": () => ({
      entries: onWindows(disk)
        ? [...FAKE_WINDOWS_LAUNCHERS]
        : [...FAKE_LAUNCHERS],
      hiddenCount: 0,
    }),
    "packageScripts:watch": () => ({
      scripts: {
        dev: "vite dev --port 5173",
        test: "vitest run",
        "theme:check": "node scripts/check-theme-contract.mjs",
      },
      packageManager: "pnpm",
      groups: [
        {
          file: "package.json",
          labels: { dev: "dev", test: "test", "theme:check": "theme:check" },
        },
      ],
      usage: {
        dev: { lastUsed: Date.now() - 12 * 60_000, recentCount: 9 },
        test: { lastUsed: Date.now() - 26 * 60_000, recentCount: 3 },
      },
      ...scriptArrangement,
    }),
    "packageScripts:setSort": ({ mode }) => {
      scriptArrangement = { ...scriptArrangement, sort: mode };
    },
    "packageScripts:setOrder": ({ arranged }) => {
      scriptArrangement = { ...scriptArrangement, order: arranged };
    },
    "packageScripts:setLaunchRow": ({ scriptName, onRow }) => {
      scriptArrangement = {
        ...scriptArrangement,
        launchRow: scriptArrangement.launchRow
          .filter((name) => name !== scriptName)
          .concat(onRow ? [scriptName] : []),
      };
    },
    "githubCli:readiness": () => {
      const gh = pose.get("gh");
      return {
        installed: gh !== "missing",
        authed: gh === null,
        unavailable:
          gh === null
            ? null
            : gh === "missing"
              ? "gh-missing"
              : "gh-signed-out",
      };
    },
    "githubCli:owners": () => ["rin", "sylophi", "dittofleet"],
    "githubCli:repos": () => [
      "sylophi/shigoto-no-mori",
      "dittofleet/terrier",
      "rin/dotfiles",
      "dittofleet/port-pool",
      "rin/notes",
    ],
    "githubCli:publish": async ({ projectId, owner = "rin" }) => {
      await sleep(1500);
      const at = forest.projects.findIndex((entry) => entry.id === projectId);
      const project = forest.projects[at];
      if (!project) throw new Error("Unknown project");
      forest.projects[at] = {
        ...project,
        identity: `remote:github.com/${owner}/${project.name}`,
      };
    },
    "terrier:readiness": () => ({ installed: true, readable: true }),
    "githubCli:watchProjectPullRequests": ({ projectId }) =>
      fakePullRequests(projectId),
    "githubCli:worktreePullRequest": ({ branch }) =>
      fakePullRequestDetail(branch),
    "githubCli:pullRequestDiff": () => fakePatch,
    "githubCli:repoMergeConfig": () =>
      pose.has("gh") ? null : FAKE_REPO_MERGE_CONFIG,
    "githubCli:repoDescription": ({ projectId }) =>
      repoDescriptionFor(
        forest.projects.find((project) => project.id === projectId)?.name ?? "",
      ),
    "githubCli:mergePullRequest": ({ method }) => fakeMergePullRequest(method),
    "githubCli:disablePullRequestAutoMerge": () => fakeDisableAutoMerge(),
    "githubCli:closePullRequest": () => fakeClosePullRequest(),
    "githubCli:pullRequestDraft": ({ projectId, worktreeId }) => {
      const worktree = findWorktree(worktreeId);
      if (!worktree) throw new Error("Unknown worktree");
      return fakePullRequestDraft(projectId, worktree);
    },
    "githubCli:pullRequestCompare": ({ worktreeId }) =>
      fakePullRequestCompare(findWorktree(worktreeId)?.recentCommits ?? []),
    "githubCli:pullRequestOptions": () => FAKE_PULL_REQUEST_OPTIONS,
    "githubCli:stageAttachment": async () => {
      await sleep(150);
    },
    "githubCli:stageAttachmentFromUrl": async ({ stem }) => {
      await sleep(900);
      return { name: `${stem}.png`, type: "image/png" };
    },
    "githubCli:discardAttachment": () => {},
    "githubCli:createPullRequest": async (
      { worktreeId, base, title, body, draft },
      signal?: AbortSignal,
    ) => {
      const worktree = await syncAfter((w) => {
        w.hasUpstream = true;
        pushed(w);
      })({ worktreeId }, signal);
      return fakeCreatePullRequest({
        branch: worktree.branch,
        base,
        title,
        body,
        draft,
      });
    },
    "sync:worktreeFolder": ({ relative }) => [...(FAKE_TREE[relative] ?? [])],
    "sync:ignoredPaths": () => ({
      paths: [...FAKE_IGNORED_PATHS],
      total: FAKE_IGNORED_PATHS.length,
      patterns: [...FAKE_IGNORED_PATHS],
    }),
    "mirror:list": () => ({
      daemon: posedMirrorEngine(),
      sessions: fakeMirrors.sessions.filter(
        (session) => fakeRunners.get(session) === forest.deviceId,
      ),
      serving: fakeMirrors.serving
        .filter((stream) => stream.deviceId === forest.deviceId)
        .map(({ deviceId: _device, ...stream }) => stream),
      starting: [],
    }),
    "scripts:watch": () => ({
      runs: [...(fakeRunningScripts[forest.deviceId] ?? [])],
      ended: [...(fakeEndedScripts[forest.deviceId] ?? [])],
    }),
    "packageScripts:run": ({ projectId, worktreeId, scriptName }) => {
      const run = {
        runId: `run-${Date.now().toString(36)}`,
        projectId,
        worktreeId,
        slot: { kind: "package" as const, name: scriptName },
        startedAt: Date.now(),
        interactive: true,
      };
      fakeRunningScripts[forest.deviceId] = [
        ...(fakeRunningScripts[forest.deviceId] ?? []),
        run,
      ];
      fakeEndedScripts[forest.deviceId] = endedElsewhere(forest.deviceId, run);
      return { runId: run.runId };
    },
    "scripts:cancel": ({ runId }) => {
      const runs = fakeRunningScripts[forest.deviceId] ?? [];
      const run = runs.find((entry) => entry.runId === runId);
      if (run === undefined) return { cancelled: false };
      fakeRunningScripts[forest.deviceId] = runs.filter(
        (entry) => entry !== run,
      );
      fakeEndedScripts[forest.deviceId] = [
        ...endedElsewhere(forest.deviceId, run),
        { ...run, code: null, endedAt: Date.now() },
      ];
      fakeScriptFeed(run).end();
      return { cancelled: true };
    },
    "scripts:clear": ({ runId }) => {
      fakeEndedScripts[forest.deviceId] = (
        fakeEndedScripts[forest.deviceId] ?? []
      ).filter((run) => run.runId !== runId);
    },
    "terminals:list": () => ({
      terminals: [...(fakeOpenTerminals[forest.deviceId] ?? [])],
    }),
    "terminals:attach": ({ terminalId }) => ({
      kind: "history" as const,
      data: `\x1b[2m${terminalId}\x1b[0m\r\n$ `,
      incarnation: "0".repeat(32),
      seq: 0,
      reset: true,
    }),
    "terminals:open": ({ projectId, worktreeId }) => ({
      terminalId: openFakeTerminal(projectId, worktreeId),
    }),
    "terminals:move": ({ terminalId, worktreeId }) => {
      const terminals = fakeOpenTerminals[forest.deviceId] ?? [];
      const at = terminals.findIndex((t) => t.terminalId === terminalId);
      const terminal = terminals[at];
      if (terminal) terminals[at] = { ...terminal, worktreeId };
    },
    "terminals:close": ({ terminalId }) => {
      fakeOpenTerminals[forest.deviceId] = (
        fakeOpenTerminals[forest.deviceId] ?? []
      ).filter((terminal) => terminal.terminalId !== terminalId);
    },
    "mirror:history": ({ localWorktreeId }) => ({
      events: [...(fakeMirrors.history[localWorktreeId] ?? [])],
    }),
    "mirror:stop": ({ session }) => {
      const entry = findFakeSession(session);
      fakeMirrors.sessions = fakeMirrors.sessions.filter(
        (s) => s.session !== session,
      );
      fakeMirrors.serving = fakeMirrors.serving.filter(
        (stream) =>
          !(
            entry !== undefined &&
            stream.deviceId === entry.deviceId &&
            stream.worktreeId === entry.worktreeId
          ),
      );
      const copyForest = entry && forests[entry.deviceId];
      if (entry) noteMirrorEvent(entry.localWorktreeId, "stopped", "");
      if (entry && copyForest) {
        copyForest.worktrees[entry.projectId] = (
          copyForest.worktrees[entry.projectId] ?? []
        ).filter((w) => w.id !== entry.worktreeId);
        mirrorWires.get(entry.deviceId)?.("git:projectChanged", {
          projectId: entry.projectId,
        });
      }
      mirrorChanged();
    },
    "mirror:pause": ({ session }) => setMirrorPaused(session, true),
    "mirror:resume": ({ session }) => setMirrorPaused(session, false),
    "mirror:setIgnores": ({
      session,
      ignoreMode,
      ignores,
    }: {
      session: string;
      ignoreMode: MirrorSession["ignoreMode"];
      ignores: readonly string[];
    }) => {
      const entry = findFakeSession(session);
      if (entry === undefined) throw new Error("[fake-host] no such mirror");
      entry.session = `sync_${fakeSessionSerial++}`;
      entry.ignoreMode = ignoreMode;
      entry.ignores = [...ignores];
      entry.createdAt = Date.now();
      entry.successfulCycles = 0;
      noteMirrorEvent(
        entry.localWorktreeId,
        "ignores-changed",
        summarizeIgnores(ignoreMode, ignores),
      );
      mirrorChanged();
      return { session: entry.session };
    },
    ...(forest.deviceId === LOCAL_DEVICE_ID
      ? {
          "sync:queued": () => [...fakeQueue.values()],
          "sync:queueMove": (input) => {
            const key = queuedMoveKey(input);
            fakeQueue.set(key, { ...input, state: { status: "waiting" } });
            if (directSessions.has(input.deviceId)) void runFakeQueued(key);
          },
          "sync:dropQueuedMove": (ref) => {
            fakeQueue.delete(queuedMoveKey(ref));
          },
          "sync:teardownSource": (input) => {
            const source =
              input.direction === "pull" ? forests[input.deviceId] : forest;
            if (source !== undefined) {
              source.worktrees[input.projectId] = (
                source.worktrees[input.projectId] ?? []
              ).filter((entry) => entry.id !== input.worktreeId);
            }
            return { sourceRemoved: true };
          },
        }
      : {}),
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function setHooks(
  harnesses: AgentHarnessStatus[],
  id: string,
  hooks: AgentHarnessStatus["hooks"],
): AgentHarnessStatus[] {
  return harnesses.map((harness) => {
    if (harness.id !== id) return harness;
    const { trusted: _trusted, ...rest } = harness;
    return hooks === "installed" && id === "codex"
      ? { ...rest, hooks, trusted: false }
      : { ...rest, hooks };
  });
}

function setShellHooks(
  status: ShellIntegrationStatus,
  install: boolean,
): ShellIntegrationStatus {
  return {
    ...status,
    shells: status.shells.map((hook) => ({
      ...hook,
      state:
        install && hook.shell === status.interactiveShell
          ? "installed"
          : !install && hook.state === "installed"
            ? "missing"
            : hook.state,
    })),
  };
}

function pushed(worktree: FakeWorktree): void {
  worktree.ahead = 0;
  worktree.unpushedCount = 0;
}

function evened(worktree: FakeWorktree): void {
  worktree.behind = 0;
  pushed(worktree);
}

const fakeQueue = new Map<string, SyncQueuedMove>();

function settleFakeQueued(key: string, state: SyncQueuedMove["state"]) {
  const move = fakeQueue.get(key);
  if (move === undefined) return;
  fakeQueue.set(key, { ...move, state });
  mirrorWires.get(LOCAL_DEVICE_ID)?.("mirror:changed", undefined);
}

// One fake run of a transfer, a dialog's and the queue's alike.
async function fakeTransfer(
  move: SyncQueueMovePayload,
  progress: (frame: SyncPullProgress) => void,
  signal?: AbortSignal,
) {
  const local = forests[LOCAL_DEVICE_ID];
  const peer = forests[move.deviceId];
  const emit = mirrorWires.get(LOCAL_DEVICE_ID);
  if (!local || !peer || !emit) throw new Error("[fake-host] no such device");
  const [from, to] = move.direction === "send" ? [local, peer] : [peer, local];
  const source = (from.worktrees[move.projectId] ?? []).find(
    (entry) => entry.id === move.worktreeId,
  );
  if (source === undefined) {
    throw new Error("The worktree is no longer on the other device.");
  }
  const rule = resolveIgnores(selectionOfPreset(move.rule), {
    paths: [...FAKE_IGNORED_PATHS],
    total: FAKE_IGNORED_PATHS.length,
    patterns: [...FAKE_IGNORED_PATHS],
  });
  const landed =
    move.kind === "mirror"
      ? await fakeMirrorStartTo(
          from,
          {
            targetDeviceId: to.deviceId,
            projectId: move.projectId,
            worktreeId: move.worktreeId,
            runSetup: move.runSetup,
            ...rule,
          },
          progress,
          signal,
        )
      : await fakeSyncPull(
          to,
          mirrorWires.get(to.deviceId) ?? emit,
          {
            sourceDeviceId: from.deviceId,
            sourceProjectId: move.projectId,
            sourceWorktreeId: move.worktreeId,
            sourceIdentity: move.identity,
            branch: source.branch,
            worktreeName: pullWorktreeName(source),
            runSetup: move.runSetup,
            ignoreMode: rule.ignoreMode,
          },
          progress,
          signal,
        );
  if (move.kind === "transplant" && move.source === "teardown") {
    from.worktrees[move.projectId] = (
      from.worktrees[move.projectId] ?? []
    ).filter((entry) => entry.id !== move.worktreeId);
  } else if (move.kind === "transplant" && move.source === "shelve") {
    source.shelved = true;
  }
  emit("git:projectChanged", { projectId: move.projectId });
  return landed;
}

async function runFakeQueued(key: string) {
  const move = fakeQueue.get(key);
  if (move?.state.status !== "waiting") return;
  settleFakeQueued(key, { status: "running" });
  try {
    const landed = await fakeTransfer(move, () => {});
    settleFakeQueued(key, {
      status: "done",
      landed: {
        deviceId: move.direction === "send" ? move.deviceId : LOCAL_DEVICE_ID,
        projectId: landed.worktree.projectId,
        worktreeId: landed.worktree.id,
      },
    });
  } catch (error) {
    settleFakeQueued(key, {
      status: "failed",
      error: errorMessageOf(error),
    });
  }
}

function runFakeQueuedFor(deviceId: string) {
  for (const [key, move] of fakeQueue) {
    if (move.deviceId === deviceId) void runFakeQueued(key);
  }
}

const FAKE_IGNORED_PATHS = [
  ".cache/",
  ".env",
  ".env.local",
  ".eslintcache",
  ".turbo/",
  ".vite/",
  "coverage/",
  "dist/",
  "dist-cli/",
  "node_modules/",
  "out/",
  "playwright-report/",
  "src/generated/",
  "test-results/",
  "tmp/",
  "tsconfig.tsbuildinfo",
];

function fakeScriptLog(run: RunningScript): string {
  const lines =
    run.slot.kind === "package"
      ? [
          `\x1b[2m$ pnpm ${run.slot.name}\x1b[0m`,
          "",
          "  \x1b[32m\x1b[1mVITE\x1b[0m v7.1.4  ready in \x1b[1m412\x1b[0m ms",
          "",
          "  \x1b[32m➜\x1b[0m  \x1b[1mLocal\x1b[0m:   \x1b[36mhttp://localhost:5731/\x1b[0m",
          "  \x1b[2m➜  Network: use --host to expose\x1b[0m",
          "",
        ]
      : [
          "\x1b[2m$ pnpm install\x1b[0m",
          "Lockfile is up to date, resolution step is skipped",
          "Progress: resolved 812, reused 790, downloaded 22, added 812",
        ];
  return lines.join("\r\n") + "\r\n";
}

const fakeEndedScripts: Record<string, EndedScript[]> = {};

// A slot keeps one ended run, its last, as on the real host.
const endedElsewhere = (deviceId: string, run: RunningScript) =>
  (fakeEndedScripts[deviceId] ?? []).filter(
    (ended) =>
      ended.worktreeId !== run.worktreeId ||
      JSON.stringify(ended.slot) !== JSON.stringify(run.slot),
  );

type FakeScriptFeed = {
  readonly follow: Stream.Stream<ScriptFeedEvent>;
  readonly end: () => void;
};
const fakeScriptFeeds = new Map<string, FakeScriptFeed>();

// A run's output, made up when it is first asked for: its opening lines, then
// a line every few seconds until it is stopped.
function fakeScriptFeed(run: RunningScript): FakeScriptFeed {
  const known = fakeScriptFeeds.get(run.runId);
  if (known !== undefined) return known;
  const chunks = [fakeScriptLog(run)];
  const followers = new Set<Queue.Enqueue<ScriptFeedEvent, Cause.Done>>();
  let ended = false;
  const write = (data: string) => {
    chunks.push(data);
    for (const follower of followers) {
      Queue.offerUnsafe(follower, {
        kind: "output",
        data,
        seq: chunks.length,
      });
    }
  };
  const ticker = setInterval(() => {
    const time = new Date().toLocaleTimeString();
    write(
      `\x1b[2m${time}\x1b[0m \x1b[36m[vite]\x1b[0m hmr update \x1b[2m/src/App.tsx\x1b[0m\r\n`,
    );
  }, 4_000);
  const feed: FakeScriptFeed = {
    follow: Stream.callback<ScriptFeedEvent>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          Queue.offerUnsafe(queue, {
            kind: "history",
            data: chunks.join(""),
            seq: chunks.length,
            reset: true,
          });
          if (ended) {
            Queue.offerUnsafe(queue, { kind: "exit", code: null });
            Queue.endUnsafe(queue);
          } else followers.add(queue);
        }),
        () => Effect.sync(() => followers.delete(queue)),
      ),
    ),
    end: () => {
      clearInterval(ticker);
      write("\r\n\x1b[2m── stopped ──\x1b[0m\r\n");
      ended = true;
      for (const follower of followers) {
        Queue.offerUnsafe(follower, { kind: "exit", code: null });
        Queue.endUnsafe(follower);
      }
      followers.clear();
    },
  };
  fakeScriptFeeds.set(run.runId, feed);
  return feed;
}

// The stream views a fake device serves itself.
const hostViewsFor =
  (deviceId: string) =>
  (
    channel: string,
    input: unknown,
  ): Stream.Stream<unknown, unknown> | undefined => {
    if (channel === "sync:transfer" && deviceId === LOCAL_DEVICE_ID) {
      return asEvents((progress) =>
        Effect.tryPromise({
          try: (signal) =>
            fakeTransfer(input as SyncQueueMovePayload, progress, signal),
          catch: callFailureOf,
        }),
      );
    }
    if (channel !== "scripts:follow") return undefined;
    const { runId } = input as { runId: string };
    const run = [
      ...(fakeRunningScripts[deviceId] ?? []),
      ...(fakeEndedScripts[deviceId] ?? []),
    ].find((entry) => entry.runId === runId);
    return run === undefined ? Stream.empty : fakeScriptFeed(run).follow;
  };

// One mirror world for the whole fake host: a session on Studio Mac and the
// stream MacBook serves for it are two views of the same fact.
type FakeMirrorSession = Types.Mutable<MirrorSession>;
const fakeMirrors: {
  sessions: FakeMirrorSession[];
  serving: (MirrorServing & { deviceId: string })[];
  history: Record<string, MirrorEvent[]>;
} = { sessions: [], serving: [], history: {} };
const fakeRunners = new WeakMap<FakeMirrorSession, string>();
const mirrorWires = new Map<string, FixtureWire["emit"]>();
let pushFromPeer: (
  deviceId: string,
  channel: string,
  payload: unknown,
) => void = () => {};
let fakeSessionSerial = 1;
let fakePatch = COMMIT_PATCH;
let fakeLatency = 0;

function mirrorChanged() {
  for (const emit of mirrorWires.values()) emit("mirror:changed", undefined);
}

function noteMirrorEvent(
  localWorktreeId: string,
  kind: MirrorEvent["kind"],
  detail: string,
) {
  const thread = fakeMirrors.history[localWorktreeId] ?? [];
  thread.unshift({ at: Date.now(), kind, detail });
  fakeMirrors.history[localWorktreeId] = thread.slice(0, MIRROR_HISTORY_LIMIT);
}

const MIRROR_ENGINE_STATES = [
  "running",
  "starting",
  "stopped",
  "unavailable",
] as const;
function posedMirrorEngine(): (typeof MIRROR_ENGINE_STATES)[number] {
  const posed = pose.get("mirrorEngine");
  return MIRROR_ENGINE_STATES.find((state) => state === posed) ?? "running";
}

function findFakeSession(session: string): FakeMirrorSession | undefined {
  return fakeMirrors.sessions.find((s) => s.session === session);
}

function setMirrorPaused(session: string, paused: boolean) {
  const entry = findFakeSession(session);
  if (entry === undefined) return;
  entry.paused = paused;
  entry.status = paused ? "disconnected" : "watching";
  entry.statusText = paused ? "paused" : MIRROR_STATUS_WORDS[entry.status];
  noteMirrorEvent(entry.localWorktreeId, paused ? "paused" : "resumed", "");
  mirrorChanged();
}

async function fakeMirrorStartTo(
  runner: DeviceForest,
  input: {
    targetDeviceId: string;
    projectId: string;
    worktreeId: string;
    runSetup?: boolean;
    ignoreMode: MirrorSession["ignoreMode"];
    ignores: readonly string[];
  },
  progress: (frame: SyncPullProgress) => void = () => {},
  signal?: AbortSignal,
) {
  const target = forests[input.targetDeviceId];
  const emit = mirrorWires.get(input.targetDeviceId);
  const project = runner.projects.find((entry) => entry.id === input.projectId);
  const sourceWorktree = (runner.worktrees[input.projectId] ?? []).find(
    (entry) => entry.id === input.worktreeId,
  );
  if (!target || !emit || !project?.identity || !sourceWorktree) {
    throw new Error("[fake-host] no such worktree to mirror");
  }
  if (pose.get("mirrorRefused") === "1") {
    await sleep(600);
    const disk = fakeDisks[input.targetDeviceId];
    throw new RemoteCallError({
      text: `The other device answered: ${symlinksRefusal(
        `${disk?.home ?? "/Users/rin"}/.sm/wt/${project.name}`,
        disk !== undefined && onWindows(disk),
      )}`,
    });
  }
  const landed = await fakeSyncPull(
    target,
    emit,
    {
      sourceDeviceId: runner.deviceId,
      sourceProjectId: input.projectId,
      sourceWorktreeId: input.worktreeId,
      sourceIdentity: project.identity,
      branch: sourceWorktree.branch,
      landBranch: pullLandingBranch(sourceWorktree),
      worktreeName: pullWorktreeName(sourceWorktree),
      runSetup: input.runSetup,
    },
    progress,
    signal,
  );
  const tip = sourceWorktree.recentCommits[0]?.hash.slice(0, 7) ?? "58c21fe";
  const session: FakeMirrorSession = {
    session: `sync_${fakeSessionSerial++}`,
    name: sourceWorktree.branch,
    labels: { mode: "mirror" },
    localRoot: sourceWorktree.path,
    localProjectId: input.projectId,
    localWorktreeId: input.worktreeId,
    deviceId: input.targetDeviceId,
    projectId: landed.worktree.projectId,
    worktreeId: landed.worktree.id,
    remoteRoot: landed.worktree.path,
    paused: false,
    ignores: [...input.ignores],
    ignoreMode: input.ignoreMode,
    createdAt: Date.now(),
    status: "connecting-remote",
    statusText: MIRROR_STATUS_WORDS["connecting-remote"],
    successfulCycles: 0,
    conflicts: [],
    excludedConflicts: 0,
    local: endpointState(),
    remote: endpointState(),
    git: { status: "synced", detail: `both sides at ${tip}` },
  };
  fakeMirrors.sessions.push(session);
  fakeRunners.set(session, runner.deviceId);
  fakeMirrors.serving.push({
    deviceId: input.targetDeviceId,
    channelId: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
    projectId: landed.worktree.projectId,
    worktreeId: landed.worktree.id,
    peerDeviceId: runner.deviceId,
    peerWorktreeId: input.worktreeId,
    since: Date.now(),
  });
  noteMirrorEvent(
    input.worktreeId,
    "started",
    summarizeIgnores(input.ignoreMode, input.ignores),
  );
  mirrorChanged();
  void (async () => {
    const live = () => fakeMirrors.sessions.includes(session);
    const step = async (status: MirrorSession["status"], ms: number) => {
      if (!live() || session.paused) return;
      session.status = status;
      mirrorChanged();
      await sleep(ms);
    };
    await step("scanning", 900);
    await step("watching", 0);
    session.successfulCycles = 1;
    noteMirrorEvent(input.worktreeId, "connected", "");
    mirrorChanged();
    for (;;) {
      await sleep(5000);
      if (!live()) return;
      if (session.paused) continue;
      await step("scanning", 500);
      await step("staging-local", 900);
      await step("transitioning", 400);
      if (!live() || session.paused) continue;
      session.status = "watching";
      session.successfulCycles += 1;
      mirrorChanged();
    }
  })();
  return {
    ...landed,
    session: session.session,
    crlfScripts:
      pose.get("crlfScripts") === "1" && !isWindowsPath(landed.worktree.path),
  };
}

async function fakeSyncPull(
  local: DeviceForest,
  emit: FixtureWire["emit"],
  input: {
    sourceDeviceId: string;
    sourceProjectId: string;
    sourceWorktreeId: string;
    sourceIdentity: string;
    branch: string;
    landBranch?: string;
    worktreeName?: string;
    runSetup?: boolean;
    ignoreMode?: MirrorSession["ignoreMode"];
  },
  report: (frame: SyncPullProgress) => void,
  signal?: AbortSignal,
) {
  const progress = (frame: Omit<SyncPullProgress, "sourceWorktreeId">) =>
    report({ sourceWorktreeId: input.sourceWorktreeId, ...frame });
  const wait = async (ms: number) => {
    await sleep(ms);
    if (signal?.aborted) throw new Error("[fake-host] the transfer was ended");
  };
  const countUp = async (
    step: "transfer" | "files",
    totalBytes: number,
    chunk: number,
    ms: number,
  ) => {
    for (let bytes = 0; bytes < totalBytes; bytes += chunk) {
      progress({ step, bytes, totalBytes });
      await wait(ms);
    }
    progress({ step, bytes: totalBytes, totalBytes });
  };
  const files = pullBringsIgnoredFiles(input.ignoreMode);
  progress({ step: "capture" });
  await wait(900);
  await countUp("transfer", 4_820_000, 640_000, 220);
  progress({ step: "create" });
  await wait(600);
  const phases = [
    "carryOver",
    ...(input.runSetup === false ? [] : (["setup"] as const)),
    "portPoolProvision",
  ] as const;
  for (const createPhase of phases) {
    progress({ step: "create", createPhase });
    await wait(700);
  }
  progress({ step: "apply" });
  await wait(700);
  if (files) await countUp("files", 92_400_000, 11_550_000, 200);
  const project = local.projects.find(
    (entry) => entry.identity === input.sourceIdentity,
  );
  if (project === undefined) throw new Error("[fake-host] no identity match");
  const source = forests[input.sourceDeviceId];
  const sourceList = source?.worktrees[input.sourceProjectId] ?? [];
  const sourceWorktree = sourceList.find(
    (entry) => entry.id === input.sourceWorktreeId,
  );
  const name = input.worktreeName ?? sourceWorktree?.name ?? "tender-tanuki";
  const home = fakeDisks[local.deviceId]?.home ?? "/Users/rin";
  const landed = worktreeFixture({
    ...sourceWorktree,
    id: worktreeIdOf(`${local.deviceId} ${input.sourceWorktreeId}`),
    projectId: project.id,
    name,
    branch: input.landBranch ?? input.branch,
    path: `${home}/.sm/wt/${project.name}/${name}`,
    ahead: sourceWorktree?.ahead ?? 0,
    behind: 0,
    changedCount: sourceWorktree?.changedCount ?? 0,
    recentCommits: sourceWorktree?.recentCommits ?? [],
    hasRemote: true,
    divergedClean: false,
    behindPrimary: 0,
    mergedIntoPrimary: false,
    isPrimary: false,
    isExternal: false,
    detached: false,
    shelved: false,
    autoPull: false,
    agentWorking: false,
    agentSessions: [],
  });
  (local.worktrees[project.id] ??= []).push(landed);
  emit("git:projectChanged", { projectId: project.id });
  return {
    worktree: landed,
    captured: (sourceWorktree?.changedCount ?? 0) > 0,
    dirtyApplied: (sourceWorktree?.changedCount ?? 0) > 0,
    ...(files ? { files: { crossed: true, conflicts: 0 } } : {}),
  };
}

let acceptsCommands = true;
// The fixture registry is static, so revokes are recorded here.
const revoked = new Set<string>();
let deviceName = "Studio Mac";
let deviceIcon: DeviceIcon | null = null;
const detectedIcon = (): DeviceIcon => (WEB_SHELL ? "browser" : "mini");
const peerEntry = (deviceId: string) =>
  accountDevices.find((device) => device.deviceId === deviceId);

// Passed into installFakeHostBridge, not read from a global, since import
// hoisting evaluates this module before any entry-file code runs.
let WEB_SHELL = false;
const WEB_DEVICE_ID = "dev_beefcafe01";
let villageLife = false;

const PEER_KEYS: Record<string, string> = {
  sm: LOCAL_DEVICE_ID,
  mb: MACBOOK_ID,
  mini: MINI_ID,
  imac: WORK_IMAC_ID,
};
const roster = new Set<string>();
const directSessions = new Set<string>();
const stagedUpdates = new Set<string>();
const downloadingUpdates = new Set<string>();
const updatingDevices = new Set<string>();
const updatedDevices = new Set<string>();

const notSharing = new Set<string>();
const outdatedPeers = new Map<string, readonly string[]>();
const coreOutdatedPeers = new Set<string>();
let outdatedSide: OutdatedSide = "peer";

function outdatedRefusal(
  deviceId: string,
  channel: string,
): ModuleOutdatedError | undefined {
  const module = channel.slice(0, channel.indexOf(":"));
  if (outdatedPeers.get(deviceId)?.includes(module) !== true) return undefined;
  const page = WEB_SHELL ? WEB_DEVICE_ID : LOCAL_DEVICE_ID;
  const [older, newer] =
    outdatedSide === "peer" ? [deviceId, page] : [page, deviceId];
  return new ModuleOutdatedError({ module, older, newer });
}
const FAKE_UPDATE_VERSION = "3.1.0";

function initPresence(): void {
  const posed = pose.get("peers");
  const entries = (
    posed ?? (WEB_SHELL ? "sm:connected,mb:connected" : "mb:connected")
  ).split(",");
  for (const entry of entries) {
    const [key, state] = entry.split(":");
    const id = PEER_KEYS[key?.trim() ?? ""];
    if (id === undefined) continue;
    if (state === "connected" || state === "online") roster.add(id);
    if (state === "connected") directSessions.add(id);
  }
  posedDevices(pose.get("updates") ?? "", stagedUpdates);
  posedDevices(pose.get("downloading") ?? "", downloadingUpdates);
  posedDevices(pose.get("notSharing") ?? "", notSharing);
  if (pose.get("outdatedSide") === "this") outdatedSide = "this";
  for (const entry of (pose.get("outdated") ?? "").split(",")) {
    const [key, modules] = entry.split(":");
    const id = PEER_KEYS[key?.trim() ?? ""];
    if (id === undefined) continue;
    if (modules === "core") {
      coreOutdatedPeers.add(id);
      directSessions.delete(id);
    } else {
      outdatedPeers.set(id, (modules ?? "").split("."));
    }
  }
  const blocked = pose.get("hubBlocked");
  if (blocked !== null && blocked in BLOCKED) {
    const reason = blocked as keyof typeof BLOCKED;
    socketPhase = { phase: "blocked", reason, message: BLOCKED[reason] };
  }
}

const CROWD_NAMES = [
  "lichen",
  "terrier",
  "whatagain",
  "dropcube",
  "headroom",
  "songloupe",
  "picto-place",
  "leatcer",
  "mise-en-scene",
  "rm-to-trash",
  "daramdrop",
  "agent-snippets",
  "celery",
  "lookout",
  "previewer",
  "powder-game",
  "website",
  "skills",
  "tuneloupe",
  "fileatlas",
];
const CROWD_ANIMALS = ["sly-stoat", "plain-plover"];
const CROWD_OWNERS = ["sylophi", "rin", "kaiju-labs"];

function initFresh(): void {
  const local = forests[LOCAL_DEVICE_ID];
  if (pose.get("fresh") !== "1") return;
  if (local === undefined) return;
  local.projects.length = 0;
  for (const key of Object.keys(local.worktrees)) delete local.worktrees[key];
  fakeRunningScripts[LOCAL_DEVICE_ID] = [];
  fakeOpenTerminals[LOCAL_DEVICE_ID] = [];
}

function initCrowd(): void {
  const posed = Number(pose.get("crowd"));
  const local = forests[LOCAL_DEVICE_ID];
  if (!Number.isInteger(posed) || posed <= 0 || local === undefined) return;
  const macbook =
    pose.get("crowdShared") === "1" ? forests[MACBOOK_ID] : undefined;
  const shared = macbook !== undefined;
  CROWD_NAMES.slice(0, posed).forEach((name, i) => {
    const checkout = (
      forest: DeviceForest,
      id: string,
      path: string,
      extra: (id: string) => FakeWorktree[] = () => [],
    ) => {
      forest.projects.push({
        id,
        name,
        path,
        pathExists: true,
        identity: shared ? `root:crowd${String(i).padStart(12, "0")}` : null,
        remote:
          i % 7 === 6 ? null : `github.com/${CROWD_OWNERS[i % 3]}/${name}`,
        source: shared ? "terrier" : undefined,
        lastUsed: Date.now() - (i + 6) * 86_400_000,
        recentCount: 1,
      });
      forest.worktrees[id] = [
        worktreeFixture({
          id: worktreeIdOf(id),
          projectId: id,
          name,
          branch: "main",
          path,
          isPrimary: true,
        }),
        ...extra(id),
      ];
    };
    checkout(local, `p_crowd_${i}`, `/Users/rin/dev/${name}`, (id) =>
      CROWD_ANIMALS.slice(0, i % 8 === 0 ? 1 : i % 4 === 0 ? 2 : 0).map(
        (animal, n) =>
          worktreeFixture({
            id: worktreeIdOf(`crowd ${i} ${n}`),
            projectId: id,
            name: animal,
            branch: n === 0 ? "fix-flaky-sync" : "exp/redo-cache",
            path: `/Users/rin/.sm/wt/${name}/${animal}`,
          }),
      ),
    );
    if (shared && i % 5 !== 4) {
      checkout(macbook, `mb_crowd_${i}`, `/Users/rtakeda/dev/${name}`);
    }
  });
}

function initMissing(): void {
  const local = forests[LOCAL_DEVICE_ID];
  const disk = fakeDisks[LOCAL_DEVICE_ID];
  if (pose.get("missing") !== "1" || local === undefined || !disk) return;
  disk.dirs["/Users/rin/dev"]?.push({ name: "tanuki-notes", isGitRepo: true });
  disk.dirs["/Users/rin/dev/tanuki-notes"] = [];
  const path = "/Users/rin/projects/tanuki-notes";
  local.projects.push({
    id: "p_missing",
    name: "tanuki-notes",
    path,
    pathExists: false,
    identity: null,
    remote: null,
    lastUsed: Date.now() - 9 * 86_400_000,
    recentCount: 0,
  });
  local.worktrees["p_missing"] = [
    worktreeFixture({
      id: "d40000000001",
      projectId: "p_missing",
      name: "tanuki-notes",
      branch: "main",
      path,
      isPrimary: true,
    }),
  ];
}

const WINDOWS_NAMES: Record<string, string> = {
  [LOCAL_DEVICE_ID]: "Studio PC",
  [MACBOOK_ID]: "ThinkPad",
  [MINI_ID]: "NUC",
  [WORK_IMAC_ID]: "Work PC",
};

const onC = (path: string) => (path.startsWith("/") ? `C:${path}` : path);
const folder = (name: string) => ({ name, isGitRepo: false });

// What the host would be doing to a row: `<worktree id>:remove`, `:move`, or
// `:create:<phase>`.
function initBusy(): void {
  const [id, kind, phase] = (pose.get("busy") ?? "").split(":");
  const rows = Object.values(forests[LOCAL_DEVICE_ID]?.worktrees ?? {}).flat();
  const row = rows.find((worktree) => worktree.id === id);
  if (row === undefined) return;
  Object.assign(row, {
    busy: { kind, ...(phase === undefined ? {} : { phase }) },
  });
}

function initWindows(): void {
  const posed = new Set<string>();
  posedDevices(pose.get("windows") ?? "", posed);
  for (const id of posed) {
    const device = peerEntry(id);
    if (device !== undefined) {
      device.platform = "win32";
      device.name = WINDOWS_NAMES[id] ?? device.name;
      if (id === LOCAL_DEVICE_ID) deviceName = device.name;
    }
    const forest = forests[id];
    if (forest !== undefined) {
      forest.projects = forest.projects.map((project) => ({
        ...project,
        path: onC(project.path),
      }));
      for (const rows of Object.values(forest.worktrees)) {
        for (const row of rows) row.path = onC(row.path);
      }
    }
    const disk = fakeDisks[id];
    if (disk !== undefined) {
      const user = lastSegment(disk.home);
      disk.home = onC(disk.home);
      disk.dirs = {
        "/": [folder("C:"), folder("D:")],
        "C:/": [folder("Users")],
        "C:/Users": [folder(user)],
        "D:/": [],
        ...Object.fromEntries(
          Object.entries(disk.dirs).map(([path, entries]) => [
            onC(path),
            entries,
          ]),
        ),
      };
    }
  }
}

function posedDevices(keys: string, into: Set<string>): void {
  for (const key of keys.split(",")) {
    const id = PEER_KEYS[key.trim()];
    if (id !== undefined) into.add(id);
  }
}
let socketPhase: HubStatus["socket"] = { phase: "connected" };

function hubSnapshot(): HubStatus {
  const peerAppVersions: Record<string, string> = {};
  const peerAcceptsCommands: Record<string, boolean> = {};
  const peerSharesData: Record<string, boolean> = {};
  const peerOutdated: Record<string, OutdatedModules> = {};
  const peerCoreOutdated: Record<string, OutdatedSide> = {};
  for (const id of coreOutdatedPeers) peerCoreOutdated[id] = outdatedSide;
  for (const id of directSessions) {
    const modules = outdatedPeers.get(id);
    if (modules !== undefined) {
      peerOutdated[id] = { outdated: outdatedSide, modules };
    }
    peerAppVersions[id] = updatedDevices.has(id)
      ? FAKE_UPDATE_VERSION
      : FAKE_APP_VERSION;
    peerAcceptsCommands[id] = forests[id]?.grantsCaller ?? false;
    peerSharesData[id] = !notSharing.has(id);
  }
  return {
    socket: socketPhase,
    onlineDeviceIds: [...roster],
    peerAppVersions,
    peerAcceptsCommands,
    peerSharesData,
    peerOutdated,
    peerCoreOutdated,
    tunnel: "up",
  };
}

export function installFakeHostBridge(
  opts: {
    webShell?: boolean;
    villageLife?: boolean;
    dev?: boolean;
  } = {},
): { api: RendererApi } {
  WEB_SHELL = opts.webShell === true;
  villageLife = opts.villageLife ?? pose.get("villageLife") === "1";
  initPresence();
  initCrowd();
  initFresh();
  initMissing();
  initBusy();
  initWindows();
  const selfDeviceId = WEB_SHELL ? WEB_DEVICE_ID : LOCAL_DEVICE_ID;
  const peerWires = new Map<string, FixtureWire>();
  for (const forest of Object.values(forests)) {
    if (forest.deviceId === selfDeviceId) continue;
    peerWires.set(
      forest.deviceId,
      createFixtureWire(
        "host",
        (emit) =>
          hostHandlersFor(forest, (channel, payload) => {
            emit(channel, payload);
            pushFromPeer(forest.deviceId, channel, payload);
          }),
        hostViewsFor(forest.deviceId),
      ),
    );
  }
  const peerHop = (deviceId: string, channel: string): FixtureWire | Error => {
    const wire = peerWires.get(deviceId);
    if (wire === undefined) {
      return new Error(`[fake-host] unknown peer ${deviceId}`);
    }
    if (notSharing.has(deviceId)) return new NotSharingError();
    return outdatedRefusal(deviceId, channel) ?? wire;
  };

  const localForest = forests[LOCAL_DEVICE_ID];
  if (localForest === undefined) throw new Error("[fake-host] no local forest");
  const localHost = createFixtureWire(
    "host",
    (emit) =>
      WEB_SHELL
        ? sharedSettingsHandlersFor(WEB_DEVICE_ID, emit)
        : hostHandlersFor(localForest, emit),
    hostViewsFor(LOCAL_DEVICE_ID),
  );

  const webDevice: DeviceInfo = {
    deviceId: WEB_DEVICE_ID,
    name: "Chrome on MacBook",
    platform: WEB_PLATFORM,
    icon: "browser",
    createdAt: Date.now() - 2 * 24 * 3_600_000,
    lastSeenAt: Date.now(),
    online: true,
  };
  const registryDevices = () =>
    (WEB_SHELL ? [...accountDevices, webDevice] : accountDevices).filter(
      (device) => !revoked.has(device.deviceId),
    );

  const signedOut = !WEB_SHELL && pose.get("signedOut") === "1";
  const accountStatus = () => ({
    configured: true,
    signedIn: !signedOut,
    accountId: signedOut ? "" : FAKE_ACCOUNT_ID,
    deviceName: WEB_SHELL ? "Chrome on MacBook" : deviceName,
    deviceIcon: deviceIcon ?? detectedIcon(),
    detectedDeviceIcon: detectedIcon(),
    sharedSignIn: false,
    codeSignIn: false,
  });

  const forwards = new Map<string, PortForwardSummary>([
    [
      "a3f19c2e77b04d5586e1f20c9ab34d61",
      {
        forwardId: "a3f19c2e77b04d5586e1f20c9ab34d61",
        deviceId: MACBOOK_ID,
        remotePort: 5173,
        localPort: 5173,
        connCount: 2,
        worktree: { projectId: "mb_sm", worktreeId: "a1b2c3d4e5f6" },
      },
    ],
  ]);
  if (pose.get("fresh") === "1") forwards.clear();
  if (pose.get("liveEdge") === "1") {
    addLiveEdgeRuns();
    forwards.set("b7e0aa9c1d2f4e6081b3c5d7e9f1a2b4", {
      forwardId: "b7e0aa9c1d2f4e6081b3c5d7e9f1a2b4",
      deviceId: MACBOOK_ID,
      remotePort: 3000,
      localPort: 3001,
      connCount: 0,
    });
  }

  const clientHandlers: FixtureHandlers = {
    "account:status": accountStatus,
    "account:listDevices": () => registryDevices(),
    "account:lastListedDevices": () => registryDevices(),
    "account:acceptsCommands": () => acceptsCommands,
    "account:setAcceptsCommands": (enabled) => {
      acceptsCommands = enabled;
      client.emit("account:commandAccessChanged", enabled);
    },
    "account:revokeDevice": (deviceId) => {
      revoked.add(deviceId);
      client.emit("account:changed", { accountId: accountStatus().accountId });
    },
    "account:setDeviceName": ({
      deviceId,
      name,
    }: {
      deviceId: string;
      name: string;
    }) => {
      if (deviceId === selfDeviceId) {
        deviceName = name;
      } else {
        const entry = peerEntry(deviceId);
        if (entry !== undefined) entry.name = name;
      }
      client.emit("account:changed", { accountId: accountStatus().accountId });
      return accountStatus();
    },
    "account:setDeviceIcon": ({
      deviceId,
      icon,
    }: {
      deviceId: string;
      icon: DeviceIcon;
    }) => {
      if (deviceId === selfDeviceId) {
        deviceIcon = icon === detectedIcon() ? null : icon;
      } else {
        const entry = peerEntry(deviceId);
        if (entry !== undefined) entry.icon = icon;
      }
      client.emit("account:changed", { accountId: accountStatus().accountId });
      return accountStatus();
    },
    "account:enroll": () => accountStatus(),
    "account:signOut": () => undefined,
    "clientConfig:read": () => {
      const posedView = pose.get("view");
      const stored = storedClientConfig();
      const posed =
        villageLife && !WEB_SHELL ? { ...stored, villageLife } : stored;
      return posedView === "inbox" || posedView === "projects"
        ? { ...posed, sidebarView: posedView }
        : posed;
    },
    "clientConfig:patch": ({ set, clear }) => {
      const next = storedClientConfig();
      for (const [key, value] of Object.entries(set)) {
        if (value !== undefined) next[key] = value;
      }
      for (const key of clear) delete next[key];
      localStorage.setItem("sm.fakeHost.clientConfig", JSON.stringify(next));
    },
    "clientConfig:rotate": () => null,
    "hub:status": hubSnapshot,
    "hub:invokePeer": ({ deviceId, channel, input }, signal?: AbortSignal) => {
      const hop = peerHop(deviceId, channel);
      if (hop instanceof Error) return Promise.reject(hop);
      return hop.answer(channel, input, signal).finally(hop.touch);
    },
    "shell:openExternal": ({ url }) => {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    "shell:showItemInFolder": () => undefined,
    "releases:list": () => fakeReleases,
    "portForward:watch": () => ({ forwards: [...forwards.values()] }),
    "portForward:start": async ({
      deviceId,
      remotePort,
      localPort,
      worktree,
    }) => {
      await sleep(500);
      const bound = localPort ?? remotePort;
      if (bound === 3000) {
        throw new RemoteCallError({
          text: `listen EADDRINUSE: address already in use 127.0.0.1:${bound}`,
          code: "EADDRINUSE",
        });
      }
      let claimed = worktree;
      for (const [id, forward] of forwards) {
        if (
          forward.deviceId === deviceId &&
          forward.remotePort === remotePort
        ) {
          claimed ??= forward.worktree;
          if (forward.localPort === bound) {
            forwards.set(id, { ...forward, worktree: claimed });
            client.emit("portForward:changed", undefined);
            return { forwardId: id, localPort: bound };
          }
          forwards.delete(id);
        }
      }
      const forwardId = crypto.randomUUID().replace(/-/g, "");
      forwards.set(forwardId, {
        forwardId,
        deviceId,
        remotePort,
        localPort: bound,
        connCount: 0,
        worktree: claimed,
      });
      client.emit("portForward:changed", undefined);
      return { forwardId, localPort: bound };
    },
    "portForward:stop": ({ forwardId }) => {
      forwards.delete(forwardId);
      client.emit("portForward:changed", undefined);
    },
  };

  const client = createFixtureWire(
    "client",
    () => clientHandlers,
    (channel, input) => {
      if (channel !== "hub:watchPeer") return undefined;
      const hop = input as {
        deviceId: string;
        channel: string;
        input?: unknown;
      };
      const peer = peerHop(hop.deviceId, hop.channel);
      return peer instanceof Error
        ? Stream.fail(peer)
        : peer.link.view(hop.channel, hop.input);
    },
  );
  pushFromPeer = (deviceId, channel, payload) =>
    client.emit("hub:peerPush", { deviceId, channel, payload });

  const fixtureClient = startClientNow(
    Layer.succeed(
      ClientLinks,
      ClientLinks.of({
        linkOf: (module) =>
          scopeOf(module) === "host" ? localHost.link : client.link,
      }),
    ),
  );
  disposeWithPage(fixtureClient);
  const api: RendererApi = {
    deviceId: selfDeviceId,
    appVersion: FAKE_APP_VERSION,
    clerkPublishableKey: "pk_test_fake",
    isDev: opts.dev ?? true,
    isExperimental: false,
    isElectron: !WEB_SHELL,
    platform: WEB_SHELL
      ? WEB_PLATFORM
      : (peerEntry(LOCAL_DEVICE_ID)?.platform ?? "darwin"),
    pathOfFile: undefined,
    ...fixtureClient.api,
  };

  const pushHub = () => client.emit("hub:statusChanged", hubSnapshot());

  window.fakeHost = {
    setPeer(deviceId, state) {
      roster.delete(deviceId);
      directSessions.delete(deviceId);
      if (state !== "offline") roster.add(deviceId);
      if (state === "connected") directSessions.add(deviceId);
      pushHub();
      if (state === "connected") runFakeQueuedFor(deviceId);
    },
    setSocket(phase) {
      socketPhase = phase;
      pushHub();
    },
    setPatch(patch) {
      fakePatch = patch;
    },
    setLatency(ms) {
      fakeLatency = ms;
    },
    setMirrorConflicts(roots) {
      for (const session of fakeMirrors.sessions) {
        session.conflicts = roots.map((root) => ({
          root,
          localChanges: [{ path: root, kind: "modified" }],
          remoteChanges: [{ path: root, kind: "modified" }],
        }));
      }
      mirrorChanged();
    },
    worktree(
      deviceId,
      action,
      name,
      { projectId, changedCount, fields = {} } = {},
    ) {
      const forest = forests[deviceId];
      if (forest === undefined)
        throw new Error(`[fake-host] no device ${deviceId}`);
      const project =
        forest.projects.find((p) => p.id === projectId) ?? forest.projects[0];
      if (project === undefined) {
        throw new Error(
          `[fake-host] no project on ${deviceId} to put ${name} in`,
        );
      }
      const list = (forest.worktrees[project.id] ??= []);
      if (action === "add") {
        list.push(
          worktreeFixture({
            id: worktreeIdOf(`${project.id} ${name} ${Date.now()}`),
            projectId: project.id,
            name,
            branch: name,
            path: `${project.path}/../worktrees/${name}`,
            hasUpstream: false,
            changedCount: changedCount ?? 0,
            ...fields,
          }),
        );
      } else if (action === "update") {
        const row = list.find((w) => w.name === name);
        if (row === undefined) {
          throw new Error(`[fake-host] no worktree ${name} on ${deviceId}`);
        }
        Object.assign(row, fields);
        if (changedCount !== undefined) row.changedCount = changedCount;
      } else {
        forest.worktrees[project.id] = list.filter((w) => w.name !== name);
      }
      const moved = { projectId: project.id };
      if (deviceId === selfDeviceId) {
        localHost.emit("git:projectChanged", moved);
      } else {
        mirrorWires.get(deviceId)?.("git:projectChanged", moved);
      }
    },
    emitClient: client.emit,
    emitHost: localHost.emit,
  };

  if (pose.get("mirrored") === "1") {
    void fakeMirrorStartTo(localForest, {
      targetDeviceId: MACBOOK_ID,
      projectId: "p_sm",
      worktreeId: "a10000000003",
      ignoreMode: "gitignored",
      ignores: [],
    });
  }

  return { api };
}
