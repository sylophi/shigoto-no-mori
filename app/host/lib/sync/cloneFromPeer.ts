import { isCloneableRemote } from "@shigomori/contracts/predicates/remoteUrl";
import { isWindowsPath } from "@shigomori/contracts/projectPaths";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute } from "node:path";
import { join } from "@shigomori/engine/canonicalPath";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  SyncBundleRefSchema,
  type SyncCloneInto,
} from "@shigomori/contracts/modules/sync";
import * as Git from "@shigomori/engine/Git";
import { errnoWords } from "@shigomori/engine/platformErrors";
import { byFamily } from "@shigomori/engine/platform";
import { pidAlive } from "@shigomori/engine/processes";
import { expandHome, home } from "@shared/paths";
import * as EngineConfig from "@shigomori/engine/Config";
import * as Identity from "@shigomori/engine/Identity";
import { messageOf } from "@shigomori/engine/errorDocument";
import {
  addProject,
  findProjectByIdentity,
  listedProjects,
} from "@host/lib/projects";
import { cloneIntoOf, moveCloneParent } from "@shared/cloneDestination";
import {
  type CloneFromDeviceProgress,
  projectsContract,
} from "@shigomori/contracts/modules/projects";
import { runtimeContract } from "@shigomori/contracts/modules/runtime";
import { peerEffects } from "@host/ipc/PeerReach";
import { transferFilesOnce } from "@host/mirror/oneShot";
import { onlyIgnores } from "@shigomori/contracts/mirrorIgnores";
import { shigomoriContract } from "@shigomori/contracts/modules/shigomori";
import type {
  Project,
  ProjectSettingsPatch,
  ShigomoriConfig,
} from "@shigomori/contracts/schemas";
import { worktreeIdFromPath } from "@shigomori/engine/worktreeLayout";
import {
  landingRefOf,
  peerSource,
  type ProgressFrame,
  type WorktreeSource,
} from "./sourceLink";
import { errorMessageOf } from "@shigomori/contracts/errors";

const decodeBundleRef = Schema.decodeSync(SyncBundleRefSchema);

class CloneUnregisteredError extends Schema.TaggedError<CloneUnregisteredError>()(
  "CloneUnregisteredError",
  { path: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `${this.path} is there, but couldn't be added as a project: ${this.reason}`;
  }
}

class PeerProjectGoneError extends Schema.TaggedError<PeerProjectGoneError>()(
  "PeerProjectGoneError",
  { projectId: Schema.String },
) {
  override get message(): string {
    return "That project is no longer on the other device.";
  }
}

class NoRepoIdentityError extends Schema.TaggedError<NoRepoIdentityError>()(
  "NoRepoIdentityError",
  { name: Schema.String },
) {
  override get message(): string {
    return `${this.name} can't be told apart from any other repo (it has no commits yet), so it can't be cloned.`;
  }
}

class ProjectAlreadyHereError extends Schema.TaggedError<ProjectAlreadyHereError>()(
  "ProjectAlreadyHereError",
  { name: Schema.String, path: Schema.String },
) {
  override get message(): string {
    return `${this.name} is already on this device, at ${this.path}.`;
  }
}

const registerClone = (dest: string) =>
  addProject(dest).pipe(
    Effect.mapError(
      (error) =>
        new CloneUnregisteredError({
          path: dest,
          reason: messageOf(error),
        }),
    ),
  );

const PENDING = "sm-clone-pending";
const Pending = Schema.fromJsonString(
  Schema.Struct({ dest: Schema.String, identity: Schema.String }),
);

const pendingIn = (dir: string) =>
  Effect.promise(() =>
    readFile(join(dir, ".git", PENDING), "utf8").then(
      (text) => Option.getOrNull(Schema.decodeOption(Pending)(text)),
      () => null,
    ),
  );

const finishRegister = (dest: string) =>
  Effect.tap(registerClone(dest), () =>
    Effect.promise(() =>
      rm(join(dest, ".git", PENDING), { force: true }).catch(() => {}),
    ),
  );

const sweepPartials = (parent: string, name: string) =>
  Effect.gen(function* () {
    const prefix = `.${name}.partial-`;
    const entries = yield* Effect.promise(() =>
      readdir(parent).catch((): string[] => []),
    );
    for (const entry of entries) {
      const pid = Number(entry.slice(prefix.length));
      if (
        entry.startsWith(prefix) &&
        Number.isInteger(pid) &&
        pid > 1 &&
        !(yield* pidAlive(pid))
      ) {
        yield* Effect.promise(() =>
          rm(join(parent, entry), { recursive: true, force: true }),
        );
      }
    }
  });

export const cloneDestination = (
  { parentDir, name }: SyncCloneInto,
  identity: string | null,
) =>
  Effect.gen(function* () {
    const dest = join(expandHome(parentDir), name);
    const there = yield* Effect.promise(() =>
      lstat(dest).then(
        () => true,
        () => false,
      ),
    );
    if (!there) return "free" as const;
    return identity !== null &&
      (yield* (yield* Identity.Identity).of(dest)).identity === identity
      ? ("same-repo" as const)
      : ("taken" as const);
  });

export const cloneCheckoutFromPeer = Effect.fnUntraced(function* (
  source: WorktreeSource,
  { parentDir, name }: SyncCloneInto,
  landing: string | undefined,
  identity: string,
  onProgress?: (bytes: number, totalBytes: number) => void,
) {
  const parent = expandHome(parentDir);
  // Reject Windows drive paths on POSIX where they would be treated as
  // relative.
  if (
    byFamily({
      posix: isWindowsPath(parent.replaceAll("\\", "/")),
      windows: !isAbsolute(parent),
    })
  ) {
    return yield* new Git.GitRefusedError({
      reason: `The folder to clone into must be an absolute path: ${parentDir}`,
    });
  }
  yield* Effect.promise(() =>
    mkdir(parent, { recursive: true }).catch(() => {}),
  );
  const left = join(parent, name);
  const pending = yield* pendingIn(left);
  if (pending?.dest === left && pending.identity === identity) {
    return yield* finishRegister(left);
  }
  if (
    (yield* cloneDestination({ parentDir, name }, identity)) === "same-repo"
  ) {
    return yield* registerClone(left);
  }
  const [dest, { branch, ref, remoteUrl }] = yield* Effect.all(
    [
      Effect.flatMap(Git.Git, (git) => git.checkDestination(parent, name)),
      source.cloneFacts,
    ],
    { concurrency: 2 },
  );
  if (
    landing !== undefined &&
    (landing === branch ||
      landing.startsWith(`${branch}/`) ||
      branch.startsWith(`${landing}/`))
  ) {
    return yield* new Git.GitRefusedError({
      reason: `The copy would land on ${landing}, which the clone here checks out as the repo's default branch. Bring a worktree on another branch, or mirror the primary checkout.`,
    });
  }
  const branchRef = decodeBundleRef(`refs/heads/${branch}`);
  const incomingRef = landingRefOf(ref);
  yield* sweepPartials(parent, name);
  const partial = join(parent, `.${name}.partial-${process.pid}`);
  const removePartial = Effect.promise(() =>
    rm(partial, { recursive: true, force: true }).catch(() => {}),
  );

  return yield* Effect.scoped(
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () => mkdir(partial),
          catch: (error) =>
            new Git.GitRefusedError({
              reason: `Couldn't make ${dest}: ${errnoWords(error, errorMessageOf(error))}.`,
            }),
        }),
        () => removePartial,
      );
      yield* Effect.gen(function* () {
        const git = yield* Git.Git;
        yield* git.run(partial, ["init", "--quiet"]);
        // Point HEAD at branchRef before reset so non-default branch names
        // check out cleanly.
        yield* git.run(partial, ["symbolic-ref", "HEAD", branchRef]);
        const { fetched } = yield* source.fetch({
          refs: [ref],
          haves: [],
          into: { path: partial },
          onProgress,
        });
        const tip = fetched.find((entry) => entry.ref === incomingRef)?.commit;
        if (tip === undefined) {
          return yield* new Git.GitRefusedError({
            reason: `${branch} did not arrive whole from the other device.`,
          });
        }
        yield* git.updateRef({ repo: partial, ref: branchRef, commit: tip });
        yield* git.deleteRef(partial, incomingRef);
        // Skip LFS smudge because LFS objects are not in the bundle and origin
        // is not configured yet.
        yield* git.run(partial, ["reset", "--quiet", "--hard"], {
          env: { GIT_LFS_SKIP_SMUDGE: "1" },
        });
        if (remoteUrl !== null && isCloneableRemote(remoteUrl)) {
          yield* git.run(partial, ["remote", "add", "origin", remoteUrl]);
          yield* git.updateRef({
            repo: partial,
            ref: `refs/remotes/origin/${branch}`,
            commit: tip,
          });
          yield* git.run(partial, [
            "symbolic-ref",
            "refs/remotes/origin/HEAD",
            `refs/remotes/origin/${branch}`,
          ]);
          yield* git.run(partial, [
            "branch",
            "--set-upstream-to",
            `origin/${branch}`,
            "--end-of-options",
            branch,
          ]);
        }
      });
      yield* Effect.promise(() =>
        writeFile(
          join(partial, ".git", PENDING),
          Schema.encodeSync(Pending)({ dest, identity }),
        ),
      );
      return yield* Effect.uninterruptible(
        Effect.gen(function* () {
          yield* Effect.tryPromise({
            try: () => rename(partial, dest),
            catch: (error) =>
              new Git.GitRefusedError({
                reason: `Couldn't put the clone at ${dest}: ${errnoWords(error, errorMessageOf(error))}.`,
              }),
          });
          return yield* finishRegister(dest);
        }),
      );
    }),
  );
});

const settingsPatch = (
  stored: ShigomoriConfig,
  defaultBranchHere: boolean,
): ProjectSettingsPatch => ({
  ...(defaultBranchHere ? { defaultBranch: stored.defaultBranch } : {}),
  "scripts.setup": stored.scripts?.setup ?? null,
  "scripts.teardown": stored.scripts?.teardown ?? null,
  launchers: stored.launchers ?? null,
  carryOver: stored.carryOver ?? null,
  useWorktreeInclude: stored.useWorktreeInclude ?? null,
  showPrimaryInInbox: stored.showPrimaryInInbox ?? null,
  // Skip custom layout because its path belongs to the peer machine.
  ...(stored.worktreeLayout === "custom"
    ? {}
    : { worktreeLayout: stored.worktreeLayout ?? null }),
});

export const cloneProjectFromDevice = Effect.fnUntraced(function* (
  input: {
    readonly deviceId: string;
    readonly projectId: string;
    readonly parentDir?: string | undefined;
  },
  notify: (push: CloneFromDeviceProgress) => void,
) {
  const peer = (yield* peerEffects(
    projectsContract,
    input.deviceId,
  ).list()).find((project) => project.id === input.projectId);
  if (peer === undefined) {
    return yield* new PeerProjectGoneError({ projectId: input.projectId });
  }
  return yield* clonePeerProject(
    input.deviceId,
    peer,
    input.parentDir,
    (frame) =>
      notify({
        deviceId: input.deviceId,
        projectId: input.projectId,
        ...frame,
      }),
  );
});

export const clonePeerProject = Effect.fnUntraced(function* (
  deviceId: string,
  peer: Project,
  parentDir: string | undefined,
  progress: (frame: ProgressFrame) => void,
) {
  const identity = peer.identity ?? null;
  if (identity === null) {
    return yield* new NoRepoIdentityError({ name: peer.name });
  }
  const held = yield* findProjectByIdentity(identity);
  if (held !== undefined) {
    return yield* new ProjectAlreadyHereError({
      name: peer.name,
      path: held.path,
    });
  }
  const cloneInto = cloneIntoOf(
    parentDir ??
      moveCloneParent({
        sourcePath: peer.path,
        sourceHome: (yield* peerEffects(runtimeContract, deviceId).info())
          .homedir,
        destinationHome: home(),
        destinationProjects: yield* listedProjects,
      }),
    peer.path,
  );
  progress({ step: "clone" });
  const primaryId = worktreeIdFromPath(peer.path);
  const project = yield* peerSource(deviceId, {
    projectId: peer.id,
    worktreeId: primaryId,
  }).pipe(
    Effect.flatMap((source) =>
      cloneCheckoutFromPeer(
        source,
        cloneInto,
        undefined,
        identity,
        (bytes, totalBytes) => progress({ step: "clone", bytes, totalBytes }),
      ),
    ),
    Effect.scoped,
  );
  const copied = yield* Effect.gen(function* () {
    const stored = yield* peerEffects(shigomoriContract, deviceId).read({
      projectId: peer.id,
    });
    if (stored === null) return null;
    const branchHere = yield* (yield* Git.Git)
      .verifyRev(project.path, `${stored.defaultBranch}^{commit}`)
      .pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
    yield* (yield* EngineConfig.Config).patchProject(
      EngineConfig.projectScope(project),
      settingsPatch(stored, branchHere),
      { stamp: false },
    );
    return stored;
  }).pipe(
    Effect.map((stored) => ({ settings: { copied: true }, stored })),
    Effect.catch((error) =>
      Effect.succeed({
        settings: { copied: false, error: messageOf(error) },
        stored: undefined,
      }),
    ),
  );
  const { settings, stored } = copied;
  if (stored === undefined) return { project, settings };
  const files = yield* Effect.gen(function* () {
    const included =
      stored?.useWorktreeInclude === false
        ? []
        : (yield* peerEffects(projectsContract, deviceId).worktreeIncludeStatus(
            { projectId: peer.id },
          )).matchedPaths;
    const brought = [
      ...(stored?.carryOver ?? []).map((entry) => entry.path),
      ...included,
    ];
    if (brought.length === 0) return undefined;
    progress({ step: "files" });
    return yield* transferFilesOnce(
      {
        localRoot: project.path,
        localWorktreeId: worktreeIdFromPath(project.path),
        sourceDeviceId: deviceId,
        sourceProjectId: peer.id,
        sourceWorktreeId: primaryId,
        remoteRoot: peer.path,
        name: peer.name,
        ignores: onlyIgnores(brought),
      },
      (bytes, totalBytes) => progress({ step: "files", bytes, totalBytes }),
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed({
        crossed: false,
        conflicts: 0,
        error: messageOf(error),
      }),
    ),
  );
  return files === undefined
    ? { project, settings }
    : { project, settings, files };
});
