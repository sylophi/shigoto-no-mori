// Both "devices" share one node process and one sandboxed data dir. What
// separates them is the direct wire, which is the surface this proof pins.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "@shigomori/engine/canonicalPath";
import { programFile } from "@shigomori/engine/executables";
import { promisify } from "node:util";
import { afterAll, beforeAll, it } from "vitest";
import * as PeerReach from "@host/ipc/PeerReach";
import * as HostAccount from "@host/lib/HostAccount";
import * as Sharing from "@host/lib/Sharing";
import { forwardContract } from "@shigomori/contracts/modules/forward";
import {
  MIRROR_LABEL_MODE,
  isMirrorStopUnconfirmed,
  mirrorContract,
  type MirrorGitStatus,
  mirrorStopRefusalReason,
} from "@shigomori/contracts/modules/mirror";
import type { Project } from "@shigomori/contracts/schemas";
import { syncContract } from "@shigomori/contracts/modules/sync";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import * as NodeServices from "@shared/nodeServices";
import * as Effect from "effect/Effect";
import { RemoteCallError } from "@shigomori/contracts/errors";
import * as Layer from "effect/Layer";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Scope from "effect/Scope";
import * as FileSync from "@host/fileSync/FileSync";
import { forwardHandlers } from "@host/ipc/modules/forward";
import { mirrorHandlers } from "@host/ipc/modules/mirror";
import {
  type MirrorCreateInput,
  type MirrorEngine,
  MirrorError,
} from "@host/mirror/MirrorEngine";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import { syncHandlers } from "@host/ipc/modules/sync";
import { worktreesHandlers } from "@host/ipc/modules/worktrees";
import { type GitFollower, makeGitFollower } from "@host/mirror/gitFollow";
import {
  applyGitState,
  isMirrorCopy,
  markMirrorMade,
  readGitState,
} from "@host/mirror/gitState";
import {
  type MirrorSessionRaw,
  ORIGINAL_GONE_DETAIL,
} from "@host/mirror/registry";
import { carryIgnoredOnce, transferFilesOnce } from "@host/mirror/oneShot";
import { worktreeIdFromPath } from "@shigomori/engine/worktreeLayout";
import * as MirrorDaemon from "../host/mirror/MirrorDaemon.ts";
import * as MirrorGateway from "../host/mirror/MirrorGateway.ts";
import { fileEquals, makeTracker, repoRoot, waitFor } from "./lib/checkKit.mts";
import { cliSandbox } from "./lib/cliSandbox.mts";
import { inertMirrorImpl, rawMirrorSession } from "./lib/mirrorFakes.mts";
import {
  standInDeviceId,
  standInMirror,
  standInPeers,
} from "./lib/hostStandIns.mts";
import { readOnly, unreadable } from "../../packages/engine/test/lib/holds.ts";
import { runHost } from "./lib/hostRuntime.mts";
import {
  bootDirectWire,
  DIALER,
  type DirectWire,
  LISTENER,
} from "./lib/directBoot.mts";

const execFileP = promisify(execFile);
const fileSyncDir = join(repoRoot, "file-sync");

const settleBookkeeping = () =>
  runHost(
    Effect.flatMap(MirrorLedger, (ledger) => ledger.settleMirrorBookkeeping),
  );

const servesNothing = () =>
  runHost(
    Effect.map(MirrorLedger, (ledger) => ledger.listServing().length === 0),
  );

const fixture = cliSandbox("sm-mirror-check-", {
  // The fsevents binding's deprecation warning would otherwise land in the
  // build output on macOS 13+.
  CGO_CFLAGS: "-Wno-deprecated-declarations",
});
const { sandbox, smEnv, git, gitOut, addWorktree } = fixture;
const fileSyncBinary = join(sandbox, programFile("file-sync"));
const fileSyncDataDir = join(sandbox, "file-sync-data");

const read = (path: string) => readFileSync(path, "utf8");

const gatewayAddress = async () => {
  const listening = await gateway.runPromise(
    MirrorGateway.MirrorGateway.use((gw) => gw.listening),
  );
  assert.ok(Option.isSome(listening), "the mirror gateway is not listening");
  return listening.value.address;
};

const fileSync = FileSync.layer(() => fileSyncBinary);

const daemon = {
  status: () => runtime.runSync(MirrorDaemon.MirrorDaemon.use((d) => d.status)),
  sessions: () =>
    runtime.runSync(MirrorDaemon.MirrorDaemon.use((d) => d.sessions)),
  create: (input: MirrorCreateInput) =>
    runtime.runPromise(MirrorDaemon.MirrorDaemon.use((d) => d.create(input))),
  terminate: (id: string) =>
    runtime.runPromise(MirrorDaemon.MirrorDaemon.use((d) => d.terminate(id))),
};

const onDaemon = <A,>(
  f: (
    d: MirrorDaemon.MirrorDaemon["Service"],
  ) => Effect.Effect<A, MirrorDaemon.MirrorDaemonError>,
) =>
  Effect.flatMap(
    Effect.suspend(() => runtime.contextEffect),
    (context) =>
      MirrorDaemon.MirrorDaemon.use(f).pipe(
        Effect.provide(context),
        Effect.mapError((error) => new MirrorError({ reason: error.message })),
      ),
  );
const inertImpl = () =>
  inertMirrorImpl({
    status: Effect.sync(() => daemon.status()),
    sessions: Effect.sync(() => daemon.sessions()),
    create: (input) => onDaemon((d) => d.create(input)),
    terminate: (id) => Effect.asVoid(onDaemon((d) => d.terminate(id))),
    pause: (id) => Effect.asVoid(onDaemon((d) => d.pause(id))),
    resume: (id) => Effect.asVoid(onDaemon((d) => d.resume(id))),
  });

const stop = (input: Parameters<typeof mirrorHandlers.stop>[0]) =>
  runHost(mirrorHandlers.stop(input));

let listenerRepo: string;
let listenerWorktree: string;
let listenerWorktreeId: string;
let dialerRepo: string;
let dialerRoot: string;
let dialerWorktreeId: string;
let listenerProjectId: string;
let dialerProjectId: string;
let listener: DirectWire["listener"];
let toListener: DirectWire["toListener"];
let gateway: ManagedRuntime.ManagedRuntime<
  MirrorGateway.MirrorGateway | HostAccount.HostAccount,
  never
>;
let runtime: ManagedRuntime.ManagedRuntime<MirrorDaemon.MirrorDaemon, never>;
let session: string;
let follower: GitFollower;
let followerScope: Scope.Closeable;

const { track, teardown } = makeTracker();

let onSnapshot: (() => void) | null = null;

const gitStatus = () => follower.statusOf(session);
const stopFollower = () =>
  Effect.runPromise(Scope.close(followerScope, Exit.void));
const waitGit = (status: MirrorGitStatus["status"], what: string) =>
  waitFor(() => gitStatus()?.status === status, what, 30_000);

beforeAll(async () => {
  await Promise.all([
    fixture.buildSm(),
    // No VCS stamp, whose git would refuse a checkout another account owns.
    execFileP("go", ["build", "-buildvcs=false", "-o", fileSyncBinary, "."], {
      cwd: fileSyncDir,
      env: smEnv,
    }),
  ]);

  listenerRepo = await fixture.initRepo("listener-repo");
  await fixture.commitFile(listenerRepo, "readme.txt", "base\n", "base");
  listenerWorktree = await addWorktree(listenerRepo, "listener-wt", "feature");
  // The .git pointer file of a linked worktree must never cross.
  writeFileSync(join(listenerWorktree, "src.txt"), "from the listener\n");
  mkdirSync(join(listenerWorktree, "deep", "er"), { recursive: true });
  writeFileSync(join(listenerWorktree, "deep", "er", "leaf.txt"), "leaf\n");
  writeFileSync(join(listenerWorktree, ".env"), "SECRET=1\n");
  assert.ok(
    existsSync(join(listenerWorktree, ".git")) &&
      read(join(listenerWorktree, ".git")).startsWith("gitdir:"),
    "fixture: the linked worktree's .git is a pointer file",
  );
  listenerWorktreeId = worktreeIdFromPath(listenerWorktree);

  // The state a mirror start leaves behind, which the git follower needs to
  // have something to follow.
  dialerRepo = await fixture.cloneRepo(listenerRepo, "dialer-repo");
  dialerRoot = join(sandbox, "dialer-wt");
  await git(dialerRepo, [
    "worktree",
    "add",
    "-q",
    "-b",
    "feature",
    dialerRoot,
    "origin/feature",
  ]);
  writeFileSync(join(dialerRoot, "from-b.txt"), "from the dialer\n");
  dialerWorktreeId = worktreeIdFromPath(dialerRoot);

  await fixture.useCli();
  listenerProjectId = await fixture.projectIdOf(listenerRepo);
  dialerProjectId = await fixture.projectIdOf(dialerRepo);

  ({ listener, toListener } = await bootDirectWire(track, {
    provide: fileSync.pipe(Layer.provide(NodeServices.layer)),
    contracts: [
      [forwardContract, forwardHandlers],
      [worktreesContract, worktreesHandlers],
      [syncContract, syncHandlers],
      [mirrorContract, mirrorHandlers],
    ],
  }));
  standInPeers(toListener);
  standInDeviceId(DIALER);

  const ledger = await runHost(Effect.service(MirrorLedger));
  gateway = ManagedRuntime.make(
    MirrorGateway.layer.pipe(
      Layer.provide(
        Layer.succeed(PeerReach.PeerReach, PeerReach.make(toListener)),
      ),
      Layer.provide(Layer.succeed(MirrorLedger, ledger)),
      Layer.provideMerge(HostAccount.layer),
      Layer.provide(
        Layer.succeed(
          Sharing.Sharing,
          Sharing.Sharing.of({
            current: Effect.succeed(true),
            now: () => true,
            changes: Stream.make(true),
            set: () => Effect.void,
          }),
        ),
      ),
    ),
  );
  track(() => gateway.dispose());
  await gateway.runPromise(
    Effect.flatMap(HostAccount.HostAccount, (account) =>
      account.set({
        accountId: "account",
        acceptsCommands: true,
      }),
    ),
  );

  await gatewayAddress();
  runtime = ManagedRuntime.make(
    MirrorDaemon.layer({ dataDir: () => fileSyncDataDir }).pipe(
      Layer.provideMerge(fileSync),
      Layer.provide(Layer.succeedContext(await gateway.context())),
      Layer.provide(NodeServices.layer),
    ),
  );
  track(() => runtime.dispose());
  runtime.runFork(
    MirrorDaemon.MirrorDaemon.use((d) =>
      Stream.runForEach(d.changes, () =>
        Effect.sync(() => {
          onSnapshot?.();
        }),
      ),
    ),
  );
  await waitFor(
    () => daemon.status() === "running",
    "the daemon to report ready",
    30_000,
  );
});

afterAll(async () => {
  await teardown();
  await fixture.remove();
});

it("granted create: seeded files converge both ways, .git pointer held back", async () => {
  listener.setAccepts(true);

  session = await daemon.create({
    localRoot: dialerRoot,
    deviceId: LISTENER,
    projectId: listenerProjectId,
    worktreeId: listenerWorktreeId,
    remoteRoot: listenerWorktree,
    name: "feature",
    localWorktreeId: dialerWorktreeId,
    labels: { localProjectId: dialerProjectId },
    ignores: ["/dist"],
  });
  await waitFor(
    () =>
      fileEquals(join(dialerRoot, "src.txt"), "from the listener\n") &&
      fileEquals(join(dialerRoot, "deep", "er", "leaf.txt"), "leaf\n") &&
      fileEquals(join(dialerRoot, ".env"), "SECRET=1\n") &&
      fileEquals(join(listenerWorktree, "from-b.txt"), "from the dialer\n"),
    "the seeded content to converge both ways",
    60_000,
  );
  assert.match(
    read(join(dialerRoot, ".git")),
    /dialer-repo/,
    "the dialer's .git pointer was overwritten",
  );
  assert.match(
    read(join(listenerWorktree, ".git")),
    /listener-repo/,
    "the listener's .git pointer was overwritten",
  );
});

it("the create's ignores hold: /dist stays on the listener while its sibling crosses", async () => {
  mkdirSync(join(listenerWorktree, "dist"), { recursive: true });
  writeFileSync(join(listenerWorktree, "dist", "bundle.js"), "built\n");
  writeFileSync(join(listenerWorktree, "beside-dist.txt"), "crosses\n");
  await waitFor(
    () => fileEquals(join(dialerRoot, "beside-dist.txt"), "crosses\n"),
    "the sibling of the ignored folder to reach the dialer",
    30_000,
  );
  assert.ok(
    !existsSync(join(dialerRoot, "dist", "bundle.js")),
    "an ignored path crossed to the dialer",
  );
});

it("git: commits on both sides report diverged and move nothing", async () => {
  followerScope = Scope.makeUnsafe();
  track(stopFollower);
  follower = await runHost(
    makeGitFollower({
      sessions: Effect.sync(() => daemon.sessions()),
      sweepMs: 60_000,
      log: (message) => console.log(message),
    }).pipe(Scope.provide(followerScope)),
  );
  onSnapshot = () => follower.sessionsChanged();
  await waitGit("synced", "the follower to report synced");
  writeFileSync(join(listenerWorktree, "a-only.txt"), "a\n");
  await waitFor(
    () => fileEquals(join(dialerRoot, "a-only.txt"), "a\n"),
    "a-only.txt to mirror",
    30_000,
  );
  await git(listenerWorktree, ["add", "a-only.txt"]);
  await git(listenerWorktree, ["commit", "-qm", "diverge on the listener"]);
  const listenerTip = await gitOut(listenerWorktree, "rev-parse", "HEAD");
  writeFileSync(join(dialerRoot, "b-only.txt"), "b\n");
  await waitFor(
    () => fileEquals(join(listenerWorktree, "b-only.txt"), "b\n"),
    "b-only.txt to mirror",
    30_000,
  );
  await git(dialerRoot, ["add", "b-only.txt"]);
  await git(dialerRoot, ["commit", "-qm", "diverge on the dialer"]);
  const dialerTip = await gitOut(dialerRoot, "rev-parse", "HEAD");
  follower.onLocalProjectChanged(dialerProjectId);
  follower.onPeerProjectChanged(LISTENER, listenerProjectId);
  await waitGit("diverged", "the follower to report diverged");
  assert.equal(
    await gitOut(listenerWorktree, "rev-parse", "HEAD"),
    listenerTip,
  );
  assert.equal(await gitOut(dialerRoot, "rev-parse", "HEAD"), dialerTip);
  // Only the listener has moved since they agreed, so the follower carries
  // its commit over.
  await git(dialerRoot, ["reset", "-q", "--hard", "HEAD~1"]);
  follower.onLocalProjectChanged(dialerProjectId);
  await waitFor(
    async () => (await gitOut(dialerRoot, "rev-parse", "HEAD")) === listenerTip,
    "the dialer to follow the listener once its own commit is dropped",
    30_000,
  );
  await waitGit("synced", "synced after resolving the divergence");
});

it("git: a checkout on the listener to a branch held by another worktree on the dialer is refused, and nothing moves", async () => {
  await addWorktree(dialerRepo, "dialer-wt2", "other");
  await git(listenerWorktree, ["checkout", "-q", "-b", "other"]);
  follower.onPeerProjectChanged(LISTENER, listenerProjectId);
  await waitGit("blocked", "the follower to refuse the held branch");
  assert.equal(
    await gitOut(dialerRoot, "symbolic-ref", "HEAD"),
    "refs/heads/feature",
  );
  await git(listenerWorktree, ["checkout", "-q", "feature"]);
  follower.onPeerProjectChanged(LISTENER, listenerProjectId);
  await waitGit("synced", "synced after the listener checks back");
});

it("git: a merge on the listener or a rebase on the dialer moves nothing until it finishes", async () => {
  // A no-ff merge of a commit with the same tree, so no file changes.
  const sideTip = await gitOut(
    listenerWorktree,
    "commit-tree",
    "HEAD^{tree}",
    "-p",
    "HEAD",
    "-m",
    "side",
  );
  await git(listenerWorktree, ["update-ref", "refs/heads/side-op", sideTip]);
  const tipBeforeOps = await gitOut(dialerRoot, "rev-parse", "HEAD");
  await git(listenerWorktree, [
    "merge",
    "-q",
    "--no-ff",
    "--no-commit",
    "side-op",
  ]);
  follower.onPeerProjectChanged(LISTENER, listenerProjectId);
  await waitGit("blocked", "the follower to report the listener's merge");
  assert.equal(await gitOut(dialerRoot, "rev-parse", "HEAD"), tipBeforeOps);
  await git(listenerWorktree, ["commit", "-qm", "merge side-op"]);
  const mergeTip = await gitOut(listenerWorktree, "rev-parse", "HEAD");
  follower.onPeerProjectChanged(LISTENER, listenerProjectId);
  await waitFor(
    async () => (await gitOut(dialerRoot, "rev-parse", "HEAD")) === mergeTip,
    "the dialer to follow the listener's finished merge",
    30_000,
  );
  await waitGit("synced", "synced after the listener's merge finished");
  // An exec that fails leaves the rebase mid-way on a detached HEAD, which
  // must not reach the listener.
  await assert.rejects(() =>
    git(dialerRoot, ["rebase", "--exec", "false", "HEAD~1"]),
  );
  follower.onLocalProjectChanged(dialerProjectId);
  await waitGit("blocked", "the follower to report the dialer's rebase");
  assert.equal(
    await gitOut(listenerWorktree, "symbolic-ref", "HEAD"),
    "refs/heads/feature",
  );
  await git(dialerRoot, ["rebase", "--abort"]);
  follower.onLocalProjectChanged(dialerProjectId);
  await waitGit("synced", "synced after the dialer's rebase was aborted");
});

it("git: a primary mirrored to a mirror/main worktree carries commits both ways with the copy's own main untouched, and a stray branch on the copy is never followed", async () => {
  // The follower reads mirror/main and main as one name.
  const listenerRoot2 = join(sandbox, "wt-a-mirror");
  await git(listenerRepo, [
    "worktree",
    "add",
    "-q",
    "-b",
    "mirror/main",
    listenerRoot2,
    "main",
  ]);
  const listenerWorktreeId2 = worktreeIdFromPath(listenerRoot2);
  const dialerPrimaryId = worktreeIdFromPath(dialerRepo);
  const mainBefore = await gitOut(listenerRepo, "rev-parse", "HEAD");
  const session2 = await daemon.create({
    localRoot: dialerRepo,
    deviceId: LISTENER,
    projectId: listenerProjectId,
    worktreeId: listenerWorktreeId2,
    remoteRoot: listenerRoot2,
    name: "main",
    localWorktreeId: dialerPrimaryId,
    labels: {
      localProjectId: dialerProjectId,
      [MIRROR_LABEL_MODE]: "mirror-branch",
    },
    ignores: [],
  });
  // In the app every snapshot pokes the follower. Here the poke is by hand
  // once the session is on the list.
  await waitFor(
    () => daemon.sessions().some((s) => s.session === session2),
    "the primary's session to reach the state stream",
  );
  follower.sessionsChanged();
  const waitGit2 = (status: MirrorGitStatus["status"], what: string) =>
    waitFor(() => follower.statusOf(session2)?.status === status, what, 30_000);
  await waitGit2("synced", "the primary's mirror to report synced");
  writeFileSync(join(dialerRepo, "primary-b.txt"), "b\n");
  await waitFor(
    () => fileEquals(join(listenerRoot2, "primary-b.txt"), "b\n"),
    "primary-b.txt to mirror",
    30_000,
  );
  await git(dialerRepo, ["add", "primary-b.txt"]);
  await git(dialerRepo, ["commit", "-qm", "on the dialer's primary"]);
  const dialerTip3 = await gitOut(dialerRepo, "rev-parse", "HEAD");
  follower.onLocalProjectChanged(dialerProjectId);
  await waitFor(
    async () =>
      (await gitOut(listenerRoot2, "rev-parse", "HEAD")) === dialerTip3,
    "the listener's mirror/main to follow the dialer's primary",
    30_000,
  );
  assert.equal(
    await gitOut(listenerRoot2, "symbolic-ref", "HEAD"),
    "refs/heads/mirror/main",
  );
  await waitGit2("synced", "synced after the dialer's primary committed");
  writeFileSync(join(listenerRoot2, "primary-a.txt"), "a\n");
  await waitFor(
    () => fileEquals(join(dialerRepo, "primary-a.txt"), "a\n"),
    "primary-a.txt to mirror",
    30_000,
  );
  await git(listenerRoot2, ["add", "primary-a.txt"]);
  await git(listenerRoot2, ["commit", "-qm", "on the listener's mirror/main"]);
  const listenerTip3 = await gitOut(listenerRoot2, "rev-parse", "HEAD");
  follower.onPeerProjectChanged(LISTENER, listenerProjectId);
  await waitFor(
    async () =>
      (await gitOut(dialerRepo, "rev-parse", "HEAD")) === listenerTip3,
    "the dialer's primary to follow the listener's mirror/main",
    30_000,
  );
  assert.equal(
    await gitOut(dialerRepo, "symbolic-ref", "HEAD"),
    "refs/heads/main",
  );
  await waitGit2("synced", "synced after the listener's mirror/main committed");
  assert.equal(
    await gitOut(listenerRepo, "rev-parse", "HEAD"),
    mainBefore,
    "the listener's own primary must not move",
  );
  await git(listenerRoot2, ["checkout", "-q", "-b", "stray"]);
  follower.onPeerProjectChanged(LISTENER, listenerProjectId);
  await waitGit2("blocked", "the follower to report the stray branch");
  assert.equal(
    await gitOut(dialerRepo, "symbolic-ref", "HEAD"),
    "refs/heads/main",
  );
  await git(listenerRoot2, ["checkout", "-q", "mirror/main"]);
  follower.onPeerProjectChanged(LISTENER, listenerProjectId);
  await waitGit2("synced", "synced once the copy is back on mirror/main");
  await daemon.terminate(session2);
  await waitFor(
    () => daemon.sessions().every((s) => s.session !== session2),
    "the primary's session to leave the state stream",
  );
});

for (const [name, moved, move] of [
  [
    "moved-branch",
    "onto another branch at the same tip",
    ["checkout", "-q", "-b", "beta"],
  ],
  [
    "moved-detached",
    "detached at the same tip",
    ["checkout", "-q", "--detach"],
  ],
] as const) {
  it(`git: an apply to a checkout moved ${moved} since its read is refused, its HEAD kept`, async () => {
    // Gives the apply something to move.
    const repo = await fixture.initRepo(name);
    await fixture.commitFile(repo, "a.txt", "a\n", "a");
    writeFileSync(join(repo, "a.txt"), "staged\n");
    await git(repo, ["add", "a.txt"]);
    const wanted = await runHost(readGitState(repo, repo, "wt"));
    await git(repo, ["reset", "-q"]);
    const current = await runHost(readGitState(repo, repo, "wt"));
    assert.notEqual(current.indexTree, wanted.indexTree);
    await git(repo, [...move]);
    const head = await gitOut(repo, "rev-parse", "--abbrev-ref", "HEAD");
    assert.deepEqual(
      await runHost(
        applyGitState(
          // As a project the apply reads only its path.
          { path: repo } as Project,
          { id: "wt", path: repo },
          { expect: current, state: wanted },
        ),
      ),
      { applied: false, refusal: { kind: "changed-locally" } },
    );
    assert.equal(await gitOut(repo, "rev-parse", "--abbrev-ref", "HEAD"), head);
  });
}

it("git: a copy that follows a switch drops the branch it leaves if the mirror made it, and keeps one that was there before", async () => {
  const repo = await fixture.initRepo("leftover-branches");
  await fixture.commitFile(repo, "a.txt", "a\n", "a");
  await git(repo, ["branch", "before"]);
  const branches = async () =>
    (await gitOut(repo, "branch", "--format=%(refname:short)"))
      .split("\n")
      .filter((branch) => branch !== "main")
      .sort();
  const follow = async (branch: string, copy: boolean) => {
    const current = await runHost(readGitState(repo, repo, "wt"));
    assert.deepEqual(
      await runHost(
        applyGitState(
          { path: repo } as Project,
          { id: "wt", path: repo },
          {
            expect: current,
            state: { ...current, head: { kind: "branch", branch } },
            copy,
          },
        ),
      ),
      { applied: true },
    );
  };
  await follow("started", true);
  assert.equal(await runHost(isMirrorCopy(repo)), false);
  await runHost(markMirrorMade(repo, "started"));
  await follow("next", true);
  assert.deepEqual(await branches(), ["before", "next"]);
  await follow("before", true);
  assert.deepEqual(await branches(), ["before"]);
  await follow("last", true);
  assert.deepEqual(await branches(), ["before", "last"]);
  await follow("before", false);
  assert.deepEqual(await branches(), ["before", "last"]);
});

it("terminate leaves both copies intact", async () => {
  onSnapshot = null;
  await stopFollower();

  await daemon.terminate(session);
  await waitFor(
    () => daemon.sessions().every((s) => s.session !== session),
    "the session to leave the state stream",
  );
  await waitFor(servesNothing, "the listener's serving list to empty", 15_000);
  assert.equal(read(join(dialerRoot, "src.txt")), "from the listener\n");
  assert.equal(read(join(listenerWorktree, "from-b.txt")), "from the dialer\n");
});

it("one-shot transfer: the admitted file crosses, the rule holds, nothing flows back", async () => {
  // Only the daemon slot's create/sessions/terminate/status are in play.
  standInMirror(inertImpl());
  mkdirSync(join(listenerWorktree, "skip"), { recursive: true });
  writeFileSync(join(listenerWorktree, "skip", "me.txt"), "stays\n");
  writeFileSync(join(listenerWorktree, "once.txt"), "once\n");
  writeFileSync(join(dialerRoot, "local-only.txt"), "mine\n");
  const once = await runHost(
    transferFilesOnce(
      {
        localRoot: dialerRoot,
        localWorktreeId: dialerWorktreeId,
        sourceDeviceId: LISTENER,
        sourceProjectId: listenerProjectId,
        sourceWorktreeId: listenerWorktreeId,
        remoteRoot: listenerWorktree,
        name: "feature",
        ignores: ["/skip"],
      },
      () => {},
    ),
  );
  assert.deepEqual(once, { crossed: true, conflicts: 0 });
  assert.equal(read(join(dialerRoot, "once.txt")), "once\n");
  assert.equal(
    existsSync(join(dialerRoot, "skip")),
    false,
    "a path under the transfer's rule crossed",
  );
  assert.equal(
    existsSync(join(listenerWorktree, "local-only.txt")),
    false,
    "a pull pushed the dialer's own file onto the listener",
  );
  await waitFor(
    () => daemon.sessions().length === 0,
    "the one-shot session to be gone",
  );
  await waitFor(
    servesNothing,
    "the listener's serving list to empty after the one-shot",
    15_000,
  );
});

it("replica pass: the copy takes the original's version of a clash and loses what only it held, while the original and what the rule leaves out are untouched", async () => {
  // A path both hold differently takes the original's version instead of
  // standing as a conflict.
  writeFileSync(join(dialerRoot, "clash.txt"), "the original's\n");
  writeFileSync(join(listenerWorktree, "clash.txt"), "the copy's create\n");
  writeFileSync(join(listenerWorktree, "stray.txt"), "only on the copy\n");
  const replica = await runHost(
    transferFilesOnce(
      {
        localRoot: dialerRoot,
        localWorktreeId: dialerWorktreeId,
        sourceDeviceId: LISTENER,
        sourceProjectId: listenerProjectId,
        sourceWorktreeId: listenerWorktreeId,
        remoteRoot: listenerWorktree,
        name: "feature",
        ignores: ["/skip"],
        direction: "replica",
      },
      () => {},
    ),
  );
  assert.deepEqual(replica, { crossed: true, conflicts: 0 });
  assert.equal(read(join(listenerWorktree, "clash.txt")), "the original's\n");
  assert.equal(read(join(dialerRoot, "clash.txt")), "the original's\n");
  assert.equal(existsSync(join(listenerWorktree, "stray.txt")), false);
  assert.equal(read(join(listenerWorktree, "skip", "me.txt")), "stays\n");
  await waitFor(
    () => daemon.sessions().length === 0,
    "the replica session to be gone",
  );
});

const holdFolder = (root: string, from: string, file: string) => {
  mkdirSync(join(root, "held"));
  mkdirSync(join(from, "held"));
  writeFileSync(join(from, "held", file), "only here\n");
  return readOnly(join(root, "held"));
};

const clearHeld = () => {
  rmSync(join(dialerRoot, "held"), { recursive: true });
  rmSync(join(listenerWorktree, "held"), { recursive: true });
};

it("one-shot transfer: a file the receiving side couldn't write keeps the files from counting as crossed, either way, while a replica still crosses", async () => {
  // What a move couldn't write is still only on its source, so its teardown
  // must not count it across.
  standInMirror(inertImpl());
  const transfer = (direction: "pull" | "push" | "replica") =>
    runHost(
      transferFilesOnce(
        {
          localRoot: dialerRoot,
          localWorktreeId: dialerWorktreeId,
          sourceDeviceId: LISTENER,
          sourceProjectId: listenerProjectId,
          sourceWorktreeId: listenerWorktreeId,
          remoteRoot: listenerWorktree,
          name: "feature",
          ignores: ["/skip"],
          direction,
        },
        () => {},
      ),
    );
  const unheld = "1 file couldn't be copied (held/new.txt)";

  const intoDialer = holdFolder(dialerRoot, listenerWorktree, "new.txt");
  try {
    assert.deepEqual(await transfer("pull"), {
      crossed: false,
      conflicts: 0,
      error: unheld,
    });
  } finally {
    intoDialer();
  }
  assert.equal(existsSync(join(dialerRoot, "held", "new.txt")), false);
  clearHeld();

  const intoListener = holdFolder(listenerWorktree, dialerRoot, "new.txt");
  try {
    assert.deepEqual(await transfer("push"), {
      crossed: false,
      conflicts: 0,
      error: unheld,
    });
    assert.deepEqual(await transfer("replica"), {
      crossed: true,
      conflicts: 0,
    });
  } finally {
    intoListener();
  }
  assert.equal(existsSync(join(listenerWorktree, "held", "new.txt")), false);
  clearHeld();
  await waitFor(
    () => daemon.sessions().length === 0,
    "the one-shot sessions to be gone",
  );
});

it("a move's files step carries only the source's ignored files: a tracked file a Windows checkout writes with CRLF is no conflict, and ignored paths past the cap keep the files from counting as crossed", async () => {
  // Of 300 ignored logs, what the engine's cap on patterns leaves out stays
  // on the source, and the outcome says so, so a teardown keeps it.
  listener.setAccepts(true);
  standInMirror(inertImpl());
  rmSync(join(listenerWorktree, "readme.txt"));
  await git(listenerWorktree, [
    "-c",
    "core.autocrlf=true",
    "checkout",
    "--",
    "readme.txt",
  ]);
  writeFileSync(join(listenerWorktree, ".gitignore"), "node_modules/\n*.log\n");
  mkdirSync(join(listenerWorktree, "node_modules", "pkg"), { recursive: true });
  writeFileSync(
    join(listenerWorktree, "node_modules", "pkg", "index.js"),
    "built\n",
  );
  for (let at = 0; at < 300; at++) {
    writeFileSync(join(listenerWorktree, `zz-${at}.log`), "log\n");
  }
  try {
    assert.equal(read(join(listenerWorktree, "readme.txt")), "base\r\n");
    assert.equal(read(join(dialerRoot, "readme.txt")), "base\n");
    const files = await runHost(
      carryIgnoredOnce(
        {
          localRoot: dialerRoot,
          localWorktreeId: dialerWorktreeId,
          sourceDeviceId: LISTENER,
          sourceProjectId: listenerProjectId,
          sourceWorktreeId: listenerWorktreeId,
          remoteRoot: listenerWorktree,
          name: "feature",
          ignoreMode: "everything",
          ignores: [],
          ignoredPaths: PeerReach.peerSyncFor(LISTENER).allIgnoredPaths({
            projectId: listenerProjectId,
            worktreeId: listenerWorktreeId,
          }),
          ignoredRepos: PeerReach.peerSyncFor(LISTENER).ignoredRepos({
            projectId: listenerProjectId,
            worktreeId: listenerWorktreeId,
          }),
          direction: "pull",
        },
        () => {},
      ),
    );
    assert.deepEqual(files, {
      crossed: false,
      conflicts: 0,
      error: "46 ignored paths didn't fit in one pass",
    });
    assert.equal(
      read(join(dialerRoot, "node_modules", "pkg", "index.js")),
      "built\n",
    );
    assert.equal(read(join(dialerRoot, "zz-0.log")), "log\n");
    assert.equal(existsSync(join(dialerRoot, "zz-99.log")), false);
    assert.equal(read(join(dialerRoot, "readme.txt")), "base\n");
    assert.equal(existsSync(join(dialerRoot, ".gitignore")), false);
  } finally {
    for (const root of [listenerWorktree, dialerRoot]) {
      rmSync(join(root, "node_modules"), { recursive: true, force: true });
      rmSync(join(root, ".gitignore"), { force: true });
      for (let at = 0; at < 300; at++) {
        rmSync(join(root, `zz-${at}.log`), { force: true });
      }
    }
    rmSync(join(listenerWorktree, "readme.txt"));
    await git(listenerWorktree, ["checkout", "--", "readme.txt"]);
  }
  await waitFor(
    () => daemon.sessions().length === 0,
    "the files step's session to be gone",
  );
});

it("a move's files step that carries a repository nested in an ignored folder doesn't count as crossed, since its history stays behind, and one the rule leaves out is no matter", async () => {
  // vendor/tool's files cross without its .git, so a teardown of the source
  // would take the history. The outcome keeps it.
  listener.setAccepts(true);
  standInMirror(inertImpl());
  const tool = join(listenerWorktree, "vendor", "tool");
  writeFileSync(join(listenerWorktree, ".gitignore"), "vendor/\n*.log\n");
  mkdirSync(tool, { recursive: true });
  writeFileSync(join(tool, "lib.txt"), "tool\n");
  writeFileSync(join(listenerWorktree, "build.log"), "log\n");
  await git(tool, ["init", "-q"]);
  await git(tool, ["add", "lib.txt"]);
  await git(tool, [
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-qm",
    "only here",
  ]);
  const carry = (ignoreMode: "everything" | "custom", ignores: string[]) =>
    runHost(
      carryIgnoredOnce(
        {
          localRoot: dialerRoot,
          localWorktreeId: dialerWorktreeId,
          sourceDeviceId: LISTENER,
          sourceProjectId: listenerProjectId,
          sourceWorktreeId: listenerWorktreeId,
          remoteRoot: listenerWorktree,
          name: "feature",
          ignoreMode,
          ignores,
          ignoredPaths: PeerReach.peerSyncFor(LISTENER).allIgnoredPaths({
            projectId: listenerProjectId,
            worktreeId: listenerWorktreeId,
          }),
          ignoredRepos: PeerReach.peerSyncFor(LISTENER).ignoredRepos({
            projectId: listenerProjectId,
            worktreeId: listenerWorktreeId,
          }),
          direction: "pull",
        },
        () => {},
      ),
    );
  try {
    assert.deepEqual(await carry("everything", []), {
      crossed: false,
      conflicts: 0,
      error: "the git history of vendor/tool isn't copied",
    });
    assert.equal(read(join(dialerRoot, "vendor", "tool", "lib.txt")), "tool\n");
    assert.equal(existsSync(join(dialerRoot, "vendor", "tool", ".git")), false);
    rmSync(join(dialerRoot, "vendor"), { recursive: true, force: true });
    rmSync(join(dialerRoot, "build.log"), { force: true });

    writeFileSync(join(listenerWorktree, "vendor", "other.txt"), "other\n");
    assert.deepEqual(await carry("custom", ["/vendor/tool"]), {
      crossed: true,
      conflicts: 0,
    });
    assert.equal(read(join(dialerRoot, "build.log")), "log\n");
    assert.equal(read(join(dialerRoot, "vendor", "other.txt")), "other\n");
    assert.equal(existsSync(join(dialerRoot, "vendor", "tool")), false);
  } finally {
    for (const root of [listenerWorktree, dialerRoot]) {
      rmSync(join(root, "vendor"), { recursive: true, force: true });
      rmSync(join(root, "build.log"), { force: true });
      rmSync(join(root, ".gitignore"), { force: true });
    }
  }
  await waitFor(
    () => daemon.sessions().length === 0,
    "the files step's session to be gone",
  );
});

it("a move's files step that finds an ignored file already on the copy with other content doesn't count as crossed, since the source holds the only copy of its own, while one the same on both sides is no conflict", async () => {
  // The copy keeps its .env, so the outcome keeps the source.
  listener.setAccepts(true);
  standInMirror(inertImpl());
  writeFileSync(
    join(listenerWorktree, ".gitignore"),
    ".env\nnode_modules/\n*.log\n",
  );
  writeFileSync(join(listenerWorktree, ".env"), "TOKEN=real\n");
  writeFileSync(join(dialerRoot, ".env"), "TOKEN=\n");
  for (const root of [listenerWorktree, dialerRoot]) {
    mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(root, "node_modules", "pkg", "index.js"), "built\n");
  }
  writeFileSync(join(listenerWorktree, "build.log"), "log\n");
  try {
    const files = await runHost(
      carryIgnoredOnce(
        {
          localRoot: dialerRoot,
          localWorktreeId: dialerWorktreeId,
          sourceDeviceId: LISTENER,
          sourceProjectId: listenerProjectId,
          sourceWorktreeId: listenerWorktreeId,
          remoteRoot: listenerWorktree,
          name: "feature",
          ignoreMode: "everything",
          ignores: [],
          ignoredPaths: PeerReach.peerSyncFor(LISTENER).allIgnoredPaths({
            projectId: listenerProjectId,
            worktreeId: listenerWorktreeId,
          }),
          ignoredRepos: PeerReach.peerSyncFor(LISTENER).ignoredRepos({
            projectId: listenerProjectId,
            worktreeId: listenerWorktreeId,
          }),
          direction: "pull",
        },
        () => {},
      ),
    );
    assert.deepEqual(files, {
      crossed: false,
      conflicts: 1,
      error: ".env was already on the copy with other content",
    });
    assert.equal(read(join(dialerRoot, ".env")), "TOKEN=\n");
    assert.equal(read(join(listenerWorktree, ".env")), "TOKEN=real\n");
    assert.equal(read(join(dialerRoot, "build.log")), "log\n");
  } finally {
    for (const root of [listenerWorktree, dialerRoot]) {
      rmSync(join(root, "node_modules"), { recursive: true, force: true });
      rmSync(join(root, ".env"), { force: true });
      rmSync(join(root, "build.log"), { force: true });
      rmSync(join(root, ".gitignore"), { force: true });
    }
  }
  await waitFor(
    () => daemon.sessions().length === 0,
    "the files step's session to be gone",
  );
});

// The session ends before `release`, so the file stays put.
const refusedStop = async (
  side: "local" | "remote",
  path: string,
  release: () => void,
) => {
  const held = await daemon.create({
    localRoot: dialerRoot,
    deviceId: LISTENER,
    projectId: listenerProjectId,
    worktreeId: listenerWorktreeId,
    remoteRoot: listenerWorktree,
    name: "feature",
    localWorktreeId: dialerWorktreeId,
    labels: { [MIRROR_LABEL_MODE]: "mirror" },
    ignores: ["/skip"],
  });
  try {
    await waitFor(
      () =>
        daemon
          .sessions()
          .some(
            (raw) =>
              raw.session === held &&
              raw.successfulCycles > 0 &&
              raw[side].problems.some((problem) => problem.path === path),
          ),
      `the ${side} side's problem with ${path}`,
      30_000,
    );
    await assert.rejects(
      stop({ session: held }),
      (error) => mirrorStopRefusalReason(error) === "a file couldn't be copied",
    );
  } finally {
    await daemon.terminate(held);
    release();
  }
  assert.equal(read(join(listenerWorktree, ...path.split("/"))), "only here\n");
};

it("stop: a file only on the copy that the original couldn't write, or the copy couldn't read, refuses removing the copy", async () => {
  standInMirror({
    ...inertImpl(),
    refreshGit: () => Effect.succeed({ status: "synced", detail: "" }),
  });
  await refusedStop(
    "local",
    "held/only-on-the-copy.txt",
    holdFolder(dialerRoot, listenerWorktree, "only-on-the-copy.txt"),
  );
  clearHeld();
  const unread = join(listenerWorktree, "unread.txt");
  writeFileSync(unread, "only here\n");
  await refusedStop("remote", "unread.txt", unreadable(unread));
  rmSync(unread);
});

const into = (
  id: string,
  deviceId: string,
  worktreeId: string,
  original: string,
) =>
  rawMirrorSession({
    session: id,
    deviceId,
    projectId: "p",
    worktreeId,
    localWorktreeId: original,
    labels: {
      [MIRROR_LABEL_MODE]: "mirror",
    },
  });

it("a moved worktree re-opens only its own mirrors, on the new path under the new id", async () => {
  // The new session runs on the new id, which the engine echoes back from
  // then on.
  const live = [
    into("s-moved", LISTENER, "wt-copy", "wt-old"),
    into("s-other", LISTENER, "wt-copy-2", "wt-kept"),
  ];
  const reopened: [string, MirrorCreateInput][] = [];
  standInMirror({
    ...inertImpl(),
    status: Effect.succeed("running"),
    sessions: Effect.succeed(live),
    recreate: (id, input) =>
      Effect.sync(() => {
        reopened.push([id, input]);
        return `${id}-again`;
      }),
  });
  await runHost(
    Effect.flatMap(MirrorLedger, (ledger) =>
      ledger.moveMirrorsOfWorktree("wt-old", {
        id: "wt-new",
        path: "/moved/here",
      }),
    ),
  );
  assert.deepEqual(
    reopened.map(([id, input]) => [
      id,
      input.localRoot,
      input.localWorktreeId,
      input.worktreeId,
    ]),
    [["s-moved", "/moved/here", "wt-new", "wt-copy"]],
  );
});

it("stop: a conflict or git not in step refuses removing the copy unforced, and an original gone never takes its copy, found by a stop or by the bookkeeping, whatever the engine calls it", async () => {
  {
    const settled: Partial<MirrorSessionRaw> = {
      status: "watching",
      successfulCycles: 3,
    };
    const liveRoot = join(sandbox, "original-here");
    mkdirSync(liveRoot, { recursive: true });
    const goneRoot = join(sandbox, "original-gone");
    const sessionOf = (id: string, fields: Partial<MirrorSessionRaw> = {}) =>
      rawMirrorSession({
        session: id,
        deviceId: LISTENER,
        projectId: "p",
        worktreeId: `wt-${id}`,
        localRoot: liveRoot,
        localWorktreeId: `orig-${id}`,
        labels: {
          [MIRROR_LABEL_MODE]: "mirror",
        },
        ...settled,
        ...fields,
      });
    const live = new Map<string, MirrorSessionRaw>();
    const put = (raw: MirrorSessionRaw) => live.set(raw.session, raw);
    const noted: Parameters<MirrorEngine["Service"]["noteEvent"]>[] = [];
    const deleted: string[] = [];
    let verdict: MirrorGitStatus = { status: "synced", detail: "" };
    let timedOut = false;
    standInMirror({
      ...inertImpl(),
      status: Effect.succeed("running"),
      sessions: Effect.sync(() => [...live.values()]),
      terminate: (id) =>
        Effect.sync(() => {
          live.delete(id);
        }),
      gitStatus: () => verdict,
      refreshGit: () => Effect.sync(() => (timedOut ? "timed-out" : verdict)),
      noteEvent: (worktreeId, kind, detail) =>
        noted.push([worktreeId, kind, detail]),
    });
    // The copy-gone probe reads no answer as the copy may be there, so no
    // refusal is waved through as a copy already gone.
    standInPeers({
      invoke: (_, channel, input) =>
        channel === "worktrees:delete"
          ? Effect.sync(() => {
              deleted.push((input as { worktreeId: string }).worktreeId);
              return { ok: true };
            })
          : Effect.fail(new RemoteCallError({ text: "not in this check" })),
      onPush: () => () => {},
      channelsFor: () => () => Promise.reject(new Error("not in this check")),
    });
    standInDeviceId(DIALER);

    // The copy may hold the only version of a conflicted file.
    put(
      sessionOf("conflicted", {
        conflicts: [{ root: "notes.md", localChanges: [], remoteChanges: [] }],
      }),
    );
    await assert.rejects(
      stop({ session: "conflicted" }),
      isMirrorStopUnconfirmed,
    );
    assert.ok(live.has("conflicted"));
    assert.deepEqual(deleted, []);
    await stop({ session: "conflicted", force: true });
    assert.ok(!live.has("conflicted"));
    assert.deepEqual(deleted, ["wt-conflicted"]);

    put(sessionOf("ahead"));
    verdict = { status: "following", detail: "to the other device" };
    await assert.rejects(stop({ session: "ahead" }), isMirrorStopUnconfirmed);
    verdict = { status: "synced", detail: "" };
    timedOut = true;
    await assert.rejects(stop({ session: "ahead" }), isMirrorStopUnconfirmed);
    timedOut = false;
    await stop({ session: "ahead" });
    assert.deepEqual(deleted, ["wt-conflicted", "wt-ahead"]);

    // The copy is the only one left, so even a forced stop keeps it.
    put(sessionOf("orphan", { localRoot: goneRoot }));
    assert.deepEqual(await stop({ session: "orphan", force: true }), {
      removedCopy: false,
    });
    assert.ok(!live.has("orphan"));
    assert.deepEqual(deleted, ["wt-conflicted", "wt-ahead"]);

    // The next snapshot ends it, whatever the engine says about it.
    put(
      sessionOf("halted", {
        localRoot: goneRoot,
        status: "halted-on-root-deletion",
      }),
    );
    const wentRoot = join(sandbox, "original-went");
    mkdirSync(wentRoot, { recursive: true });
    put(sessionOf("went", { localRoot: wentRoot }));
    await settleBookkeeping();
    assert.deepEqual([...live.keys()], ["went"]);
    rmSync(wentRoot, { recursive: true });
    put(
      sessionOf("went", {
        localRoot: wentRoot,
        conflicts: [
          {
            root: "",
            localChanges: [{ path: "", kind: "deleted" }],
            remoteChanges: [{ path: "a.txt", kind: "modified" }],
          },
        ],
      }),
    );
    await settleBookkeeping();
    assert.deepEqual([...live.keys()], []);
    assert.deepEqual(deleted, ["wt-conflicted", "wt-ahead"]);
    assert.deepEqual(
      noted
        .filter(([, , detail]) => detail === ORIGINAL_GONE_DETAIL)
        .map(([id]) => id)
        .toSorted(),
      ["orig-halted", "orig-orphan", "orig-went"],
    );
  }
});
