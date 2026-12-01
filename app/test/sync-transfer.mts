// Both "devices" share one node process and one sandboxed data dir holding
// two projects. What separates them is the link between them.
import assert from "node:assert/strict";
import * as Schema from "effect/Schema";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "@shigomori/engine/canonicalPath";
import { afterAll, beforeAll, describe, it } from "vitest";
import {
  syncContract,
  type SyncMoveRef,
} from "@shigomori/contracts/modules/sync";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import { WorktreeSchema } from "@shigomori/contracts/schemas";
import {
  standInDeviceId,
  standInMirror,
  standInPeers,
} from "./lib/hostStandIns.mts";
import { inertMirrorImpl, rawMirrorSession } from "./lib/mirrorFakes.mts";
import { runQueued } from "@host/lib/sync/queuedRun";
import { syncHandlers } from "@host/ipc/modules/sync";
import { worktreesHandlers } from "@host/ipc/modules/worktrees";
import { runHost } from "./lib/hostRuntime.mts";
import * as Effect from "effect/Effect";
import { callFailureOf, RemoteCallError } from "@shigomori/contracts/errors";
import { worktreeDataHandlers } from "@host/ipc/modules/worktreeData";
import * as Fixtures from "./lib/engineFixtures.mts";
import * as Scripts from "@host/lib/Scripts";
import { dirtyRef } from "@shigomori/engine/Dirty";
import { worktreeIdFromPath } from "@shigomori/engine/worktreeLayout";
import {
  handlerCtx,
  makeTracker,
  processAlive,
  scriptEnv,
  waitFor,
} from "./lib/checkKit.mts";
import { cliSandbox } from "./lib/cliSandbox.mts";
import { bootDirectWire, DIALER, LISTENER } from "./lib/directBoot.mts";
import type { ShigomoriConfig } from "@shigomori/contracts/schemas";
import { pidIn, SCRIPT_PID } from "../../test/testProcesses.mts";

const readShigomoriConfig = (projectId: string) =>
  runHost(Fixtures.readProjectConfig(projectId));
const readWorktreeData = (projectId: string, worktreeId: string) =>
  runHost(Fixtures.readWorktreeData(projectId, worktreeId));
const writeWorktreeData = (
  ...args: Parameters<typeof Fixtures.writeWorktreeData>
) => runHost(Fixtures.writeWorktreeData(...args));
const writeProjectConfig = (
  ...args: Parameters<typeof Fixtures.writeProjectConfig>
) => runHost(Fixtures.writeProjectConfig(...args));
const pullWorktree = (...args: Parameters<typeof syncHandlers.pullWorktree>) =>
  runHost(syncHandlers.pullWorktree(...args));
const sendWorktreeHere = (
  ...args: Parameters<typeof syncHandlers.sendWorktree>
) => runHost(syncHandlers.sendWorktree(...args));
const repoIdentityOf = (path: string) => runHost(Fixtures.repoIdentity(path));

const fixture = cliSandbox("sm-sync-check-");
const { sandbox, git, gitOut, sm } = fixture;
const { commitFile, addWorktree } = fixture;

async function refExists(repo: string, ref: string) {
  try {
    await git(repo, ["rev-parse", "--verify", "--quiet", ref]);
    return true;
  } catch {
    return false;
  }
}

let sourceRepo: string;
let targetRepo: string;
let targetProjectId: string;
let sourceProjectId: string;
let pullCtx: ReturnType<typeof handlerCtx>;
let identity: string;
let wt3Id: string;

const { track, teardown } = makeTracker();

const transplant = async (
  input: Parameters<typeof syncHandlers.pullWorktree>[0],
) => {
  const pulled = await pullWorktree(input, pullCtx);
  const torn = await runHost(
    syncHandlers.teardownSource(
      {
        direction: "pull",
        deviceId: input.sourceDeviceId,
        projectId: input.sourceProjectId,
        worktreeId: input.sourceWorktreeId,
      },
      pullCtx,
    ),
  );
  return { ...pulled, ...torn };
};

beforeAll(async () => {
  await fixture.buildSm();

  sourceRepo = await fixture.initRepo("source");
  await git(sourceRepo, ["commit", "-q", "--allow-empty", "-m", "init"]);
  await commitFile(sourceRepo, "readme.txt", "base\n", "base");

  targetRepo = await fixture.cloneRepo(sourceRepo, "target");

  await fixture.useCli();
  const { projectIdOf } = fixture;
  // Target first: both projects share one repo identity, and the pull
  // handler's identity scan takes the first registry match.
  targetProjectId = await projectIdOf(targetRepo);
  sourceProjectId = await projectIdOf(sourceRepo);

  const { listener, toListener } = await bootDirectWire(track, {
    contracts: [
      [syncContract, syncHandlers],
      [worktreesContract, worktreesHandlers],
    ],
  });
  listener.setAccepts(true);

  // The handlers run HERE as the dialer.
  standInPeers({
    ...toListener,
    invoke: (deviceId, channel, input) => {
      assert.equal(
        deviceId,
        LISTENER,
        "a peer call dialed an unexpected device",
      );
      if (channel.startsWith("mirror:")) {
        return Effect.fail(
          new RemoteCallError({ text: "this proof asks for no mirror" }),
        );
      }
      // Both devices share the data dir, so the listener's handlers answer
      // in-process.
      if (channel === "worktreeData:read") {
        return Effect.tryPromise({
          try: () =>
            runHost(
              worktreeDataHandlers.read(
                input as Parameters<typeof worktreeDataHandlers.read>[0],
              ),
            ),
          catch: callFailureOf,
        });
      }
      if (channel === "worktreeData:describe") {
        return Effect.tryPromise({
          try: () =>
            runHost(
              worktreeDataHandlers.describe(
                input as Parameters<typeof worktreeDataHandlers.describe>[0],
              ),
            ),
          catch: callFailureOf,
        });
      }
      return toListener.invoke(deviceId, channel, input);
    },
    channelsFor: (deviceId) => {
      assert.equal(deviceId, LISTENER, "the move dialed an unexpected device");
      return toListener.channelsFor(deviceId);
    },
  });
  standInDeviceId(DIALER);
  pullCtx = handlerCtx();
  const repoIdentity = await repoIdentityOf(sourceRepo);
  assert.ok(repoIdentity, "fixture repos should carry a non-null identity");
  identity = repoIdentity;
  assert.equal(
    identity,
    await repoIdentityOf(targetRepo),
    "clone and source must share a repo identity",
  );
});

afterAll(async () => {
  try {
    await teardown();
  } finally {
    await fixture.remove();
  }
});

it("transplant (clean): the worktree lands here and the source worktree, its sm data, and its branch are torn down", async () => {
  // A managed worktree: `sm rm` only deletes the branch for managed ones.
  const wt3Create = await sm(
    "create",
    "--project-id",
    sourceProjectId,
    "--branch",
    "feature3",
  );
  const wt3Doc = wt3Create.docs.find((doc) => doc.event === "created");
  assert.ok(wt3Doc, "sm create emitted no created doc");
  const wt3 = Schema.decodeUnknownSync(WorktreeSchema)(wt3Doc.worktree);
  const wt3Path = wt3.path;
  wt3Id = wt3.id;
  await commitFile(wt3Path, "third.txt", "third feature\n", "third feature");
  const feature3Tip = await gitOut(wt3Path, "rev-parse", "HEAD");
  // So the teardown's sweep of it is observable.
  await writeWorktreeData(sourceProjectId, wt3Id, { ports: [{ port: 4321 }] });
  const cleanTransplant = await transplant({
    sourceDeviceId: LISTENER,
    sourceProjectId,
    sourceWorktreeId: wt3Id,
    sourceIdentity: identity,
    branch: "feature3",
  });
  assert.equal(cleanTransplant.sourceRemoved, true);
  assert.equal(cleanTransplant.sourceError, undefined);
  assert.equal(cleanTransplant.dirtyApplied, false);
  assert.equal(cleanTransplant.worktree.branch, "feature3");
  assert.equal(
    await gitOut(cleanTransplant.worktree.path, "rev-parse", "HEAD"),
    feature3Tip,
  );
  assert.equal(
    await gitOut(cleanTransplant.worktree.path, "status", "--porcelain"),
    "",
    "a clean transplant must land a clean worktree",
  );
  assert.equal(
    existsSync(wt3Path),
    false,
    "the source worktree directory must be gone",
  );
  assert.equal(
    await readWorktreeData(sourceProjectId, wt3Id),
    null,
    "the source sm worktree data must be gone",
  );
  assert.equal(
    await refExists(sourceRepo, "refs/heads/feature3"),
    false,
    "the source branch must be deleted (DeleteBranchOnRemove default)",
  );
});

it("transplant (dirty): the capture lands applied with its index and force removes the still-dirty source worktree", async () => {
  const wt4Path = await addWorktree(
    sourceRepo,
    "wt4",
    "feature4",
    "committed.txt",
    "committed\n",
    "fourth feature",
  );
  await commitFile(wt4Path, "gone.txt", "gone\n", "a file to delete");
  await commitFile(wt4Path, "hidden.txt", "hidden\n", "a file to hide");
  await git(wt4Path, ["update-index", "--assume-unchanged", "hidden.txt"]);
  writeFileSync(join(wt4Path, "hidden.txt"), "hidden, then edited\n");
  await commitFile(wt4Path, "skipped.txt", "skipped\n", "a file to skip");
  await git(wt4Path, ["update-index", "--skip-worktree", "skipped.txt"]);
  writeFileSync(join(wt4Path, "skipped.txt"), "skipped, then edited\n");
  await commitFile(wt4Path, "dropped.txt", "dropped\n", "a file to drop");
  await git(wt4Path, ["update-index", "--assume-unchanged", "dropped.txt"]);
  rmSync(join(wt4Path, "dropped.txt"));
  writeFileSync(join(wt4Path, "staged.txt"), "staged\n");
  await git(wt4Path, ["add", "staged.txt"]);
  writeFileSync(join(wt4Path, "committed.txt"), "committed, then staged\n");
  await git(wt4Path, ["add", "committed.txt"]);
  writeFileSync(join(wt4Path, "committed.txt"), "committed, then edited\n");
  await git(wt4Path, ["mv", "readme.txt", "renamed.txt"]);
  await git(wt4Path, ["rm", "-q", "gone.txt"]);
  writeFileSync(join(wt4Path, "untracked.txt"), "untracked\n");
  const status = await gitOut(wt4Path, "status", "--porcelain");
  assert.match(status, /^R {2}readme\.txt -> renamed\.txt$/m);
  const dirtyTransplant = await transplant({
    sourceDeviceId: LISTENER,
    sourceProjectId,
    sourceWorktreeId: worktreeIdFromPath(wt4Path),
    sourceIdentity: identity,
    branch: "feature4",
  });
  assert.equal(dirtyTransplant.captured, true);
  assert.equal(dirtyTransplant.dirtyApplied, true);
  assert.equal(dirtyTransplant.sourceRemoved, true);
  for (const [file, content] of [
    ["staged.txt", "staged\n"],
    ["committed.txt", "committed, then edited\n"],
    ["hidden.txt", "hidden, then edited\n"],
    ["skipped.txt", "skipped, then edited\n"],
    ["untracked.txt", "untracked\n"],
  ] as const) {
    assert.equal(
      readFileSync(join(dirtyTransplant.worktree.path, file), "utf8"),
      content,
    );
  }
  assert.equal(
    existsSync(join(dirtyTransplant.worktree.path, "dropped.txt")),
    false,
    "the overlooked delete came back",
  );
  assert.equal(
    (
      await gitOut(dirtyTransplant.worktree.path, "status", "--porcelain")
    ).replace(/^ (M hidden|M skipped|D dropped)\.txt\n/gm, ""),
    status,
  );
  assert.equal(
    existsSync(wt4Path),
    false,
    "the dirty source worktree must be gone (the teardown's force path)",
  );
});

it("transplant (scripts running): the teardown refuses, saying the scripts still run, and the source survives", async () => {
  const wt5Path = await addWorktree(sourceRepo, "wt5", "feature5");
  const wt5Id = worktreeIdFromPath(wt5Path);
  // Through the app's registry, which is what the refusal flag consults.
  const scripts = await runHost(Scripts.Scripts);
  await runHost(
    scripts.start({
      command: 'node -e "setTimeout(() => {}, 30000)"',
      slot: { kind: "package", name: "sleep" },
      context: {
        worktree: {
          id: wt5Id,
          name: "wt5",
          branch: "feature5",
          path: wt5Path,
          isExternal: false,
        },
        project: { id: sourceProjectId, path: sourceRepo, name: "source" },
        ...scriptEnv,
      },
      notify: () => {},
    }),
  );
  try {
    const refusedTransplant = await transplant({
      sourceDeviceId: LISTENER,
      sourceProjectId,
      sourceWorktreeId: wt5Id,
      sourceIdentity: identity,
      branch: "feature5",
    });
    assert.equal(refusedTransplant.worktree.branch, "feature5");
    assert.equal(
      existsSync(refusedTransplant.worktree.path),
      true,
      "the pull half must still land the worktree here",
    );
    assert.equal(refusedTransplant.sourceRemoved, false);
    assert.match(
      refusedTransplant.sourceError ?? "",
      /^1 script is still running there\.$/,
    );
    assert.equal(
      existsSync(wt5Path),
      true,
      "the source worktree must survive a refused teardown",
    );
    assert.equal(
      scripts.worktrees().some((w) => w.worktreeId === wt5Id),
      true,
      "the refused teardown must leave the source's scripts running",
    );
  } finally {
    await runHost(scripts.stopWorktree(wt5Id));
  }
});

it("teardownSource: refuses without a receipt, refuses a source that changed after the pull, and removes it once it matches again", async () => {
  await assert.rejects(
    async () =>
      runHost(
        syncHandlers.teardownSource(
          {
            direction: "pull",
            deviceId: LISTENER,
            projectId: sourceProjectId,
            worktreeId: "0123456789ab",
          },
          pullCtx,
        ),
      ),
    /No pull recorded/,
  );
  await assert.rejects(
    async () =>
      runHost(
        syncHandlers.teardownSource(
          {
            direction: "pull",
            deviceId: LISTENER,
            projectId: sourceProjectId,
            worktreeId: wt3Id,
          },
          pullCtx,
        ),
      ),
    /No pull recorded/,
  );
  const wt6Path = await addWorktree(
    sourceRepo,
    "wt6",
    "feature6",
    "sixth.txt",
    "sixth\n",
    "sixth feature",
  );
  writeFileSync(join(wt6Path, "draft.txt"), "draft\n");
  const wt6Id = worktreeIdFromPath(wt6Path);
  const wt6Source: SyncMoveRef = {
    direction: "pull",
    deviceId: LISTENER,
    projectId: sourceProjectId,
    worktreeId: wt6Id,
  };
  const latePull = await pullWorktree(
    {
      sourceDeviceId: LISTENER,
      sourceProjectId,
      sourceWorktreeId: wt6Id,
      sourceIdentity: identity,
      branch: "feature6",
    },
    pullCtx,
  );
  assert.equal(latePull.captured, true);
  assert.equal(latePull.dirtyApplied, true);
  writeFileSync(join(wt6Path, "draft.txt"), "draft, then edited\n");
  const refusedLate = await runHost(
    syncHandlers.teardownSource(wt6Source, pullCtx),
  );
  assert.equal(refusedLate.sourceRemoved, false);
  assert.match(refusedLate.sourceError ?? "", /changed after/);
  assert.equal(existsSync(wt6Path), true, "a changed source must survive");
  writeFileSync(join(wt6Path, "draft.txt"), "draft\n");
  const lateTeardown = await runHost(
    syncHandlers.teardownSource(wt6Source, pullCtx),
  );
  assert.equal(lateTeardown.sourceRemoved, true, lateTeardown.sourceError);
  assert.equal(existsSync(wt6Path), false);
});

it("teardownSource: a source edited while its cleanup runs is kept, the check made again right before the delete", async () => {
  // A managed worktree: only those run their cleanup.
  const wt8Create = await sm(
    "create",
    "--project-id",
    sourceProjectId,
    "--branch",
    "feature8",
  );
  const wt8Doc = wt8Create.docs.find((doc) => doc.event === "created");
  assert.ok(wt8Doc, "sm create emitted no created doc");
  const wt8 = Schema.decodeUnknownSync(WorktreeSchema)(wt8Doc.worktree);
  const wt8Path = wt8.path;
  const wt8Id = wt8.id;
  await commitFile(wt8Path, "eighth.txt", "eighth\n", "eighth feature");
  writeFileSync(join(wt8Path, "draft.txt"), "draft\n");
  const pulled = await pullWorktree(
    {
      sourceDeviceId: LISTENER,
      sourceProjectId,
      sourceWorktreeId: wt8Id,
      sourceIdentity: identity,
      branch: "feature8",
    },
    pullCtx,
  );
  assert.equal(pulled.dirtyApplied, true);
  const gate = join(sourceRepo, "..", "teardown-gate");
  mkdirSync(gate, { recursive: true });
  const started = join(gate, "started");
  const release = join(gate, "release");
  const before: ShigomoriConfig | null =
    await readShigomoriConfig(sourceProjectId);
  await writeProjectConfig(sourceProjectId, {
    ...before,
    defaultBranch: "main",
    scripts: {
      teardown: `touch '${started}'; while [ ! -e '${release}' ]; do sleep 0.05; done`,
    },
  });
  let torn: Promise<unknown> | undefined;
  try {
    const tearing = runHost(
      syncHandlers.teardownSource(
        {
          direction: "pull",
          deviceId: LISTENER,
          projectId: sourceProjectId,
          worktreeId: wt8Id,
        },
        pullCtx,
      ),
    );
    torn = tearing;
    await waitFor(() => existsSync(started), "the teardown script to start");
    writeFileSync(join(wt8Path, "draft.txt"), "draft, edited meanwhile\n");
    writeFileSync(release, "");
    const result = await tearing;
    assert.equal(result.sourceRemoved, false);
    assert.match(result.sourceError ?? "", /changed after it was moved/);
    assert.equal(
      readFileSync(join(wt8Path, "draft.txt"), "utf8"),
      "draft, edited meanwhile\n",
      "the edit made during the cleanup must survive",
    );
  } finally {
    writeFileSync(release, "");
    await torn?.catch(() => undefined);
    await writeProjectConfig(
      sourceProjectId,
      before ?? { defaultBranch: "main" },
    );
    rmSync(gate, { recursive: true, force: true });
  }
});

it("sendWorktree: a dirty worktree lands on the peer with its commit and its uncommitted work, a repeat is refused by the peer, and the teardown removes the local source only while it still matches what was sent", async () => {
  const wt7Path = await addWorktree(
    sourceRepo,
    "wt7",
    "feature7",
    "seventh.txt",
    "seventh\n",
    "seventh feature",
  );
  writeFileSync(join(wt7Path, "draft.txt"), "sent draft\n");
  const wt7 = {
    targetDeviceId: LISTENER,
    projectId: sourceProjectId,
    worktreeId: worktreeIdFromPath(wt7Path),
  };
  const wt7Sent: SyncMoveRef = {
    direction: "send",
    deviceId: LISTENER,
    projectId: sourceProjectId,
    worktreeId: wt7.worktreeId,
  };
  await assert.rejects(
    async () => runHost(syncHandlers.teardownSource(wt7Sent, pullCtx)),
    /No send recorded/,
  );
  const sent = await sendWorktreeHere(wt7, pullCtx);
  assert.equal(sent.captured, true);
  assert.equal(sent.dirtyApplied, true);
  assert.equal(sent.worktree.projectId, targetProjectId);
  assert.equal(sent.worktree.branch, "feature7");
  assert.equal(
    readFileSync(join(sent.worktree.path, "seventh.txt"), "utf8"),
    "seventh\n",
    "the branch's commit landed on the peer",
  );
  assert.equal(
    readFileSync(join(sent.worktree.path, "draft.txt"), "utf8"),
    "sent draft\n",
    "the uncommitted work was re-applied on the peer",
  );
  await assert.rejects(
    () =>
      git(targetRepo, [
        "rev-parse",
        "--verify",
        "-q",
        "refs/shigomori/incoming/feature7",
      ]),
    "the peer's incoming ref must be swept",
  );
  await assert.rejects(
    async () => sendWorktreeHere(wt7, pullCtx),
    /The other device answered: feature7 is already checked out/,
  );
  writeFileSync(join(wt7Path, "draft.txt"), "sent draft, then edited\n");
  const keptSent = await runHost(syncHandlers.teardownSource(wt7Sent, pullCtx));
  assert.equal(keptSent.sourceRemoved, false);
  assert.match(keptSent.sourceError ?? "", /changed after/);
  assert.equal(existsSync(wt7Path), true, "a changed source must survive");
  writeFileSync(join(wt7Path, "draft.txt"), "sent draft\n");
  const tornSent = await runHost(syncHandlers.teardownSource(wt7Sent, pullCtx));
  assert.equal(tornSent.sourceRemoved, true, tornSent.sourceError);
  assert.equal(existsSync(wt7Path), false);
});

it("queued transplant: ignored files the copy couldn't write keep the source its teardown was asked for", async () => {
  const heldPath = await addWorktree(sourceRepo, "wt-held", "held");
  await commitFile(heldPath, "held.txt", "held\n", "held");
  const problem = { path: "notes?.md", error: "unable to create file" };
  standInMirror(
    inertMirrorImpl({
      create: () => Effect.succeed("held-files"),
      sessions: Effect.succeed([
        rawMirrorSession({
          session: "held-files",
          successfulCycles: 1,
          local: {
            connected: true,
            scanned: true,
            files: 1,
            problems: [problem],
            excludedProblems: 0,
          },
        }),
      ]),
      terminate: () => Effect.void,
    }),
  );
  const outcome = await runHost(
    runQueued({
      direction: "pull",
      deviceId: LISTENER,
      projectId: sourceProjectId,
      worktreeId: worktreeIdFromPath(heldPath),
      kind: "transplant",
      branch: "held",
      identity,
      rule: { base: "everything", leftOut: [], brought: [] },
      runSetup: false,
      source: "teardown",
    }),
  ).finally(() => standInMirror(inertMirrorImpl()));
  assert.equal(
    outcome.sourceError,
    "its ignored files didn't make it across: 1 file couldn't be copied (notes?.md).",
  );
  assert.equal(existsSync(heldPath), true, "the source must survive");
});

describe("cancelMove", () => {
  let targetConfigBefore: ShigomoriConfig | null;
  const setupPidPath = join(sandbox, "setup.pid");
  const setupPid = () =>
    existsSync(setupPidPath)
      ? pidIn(readFileSync(setupPidPath, "utf8"))
      : undefined;
  const setupStarted = async () => {
    if (existsSync(setupPidPath)) rmSync(setupPidPath);
    await waitFor(
      () => setupPid() !== undefined,
      "the target's setup script to start",
      60_000,
    );
    const pid = setupPid();
    assert.ok(pid !== undefined, "no setup pid");
    return pid;
  };
  const landedNothing = async (branch: string, sourcePath: string) => {
    const capture = dirtyRef(worktreeIdFromPath(sourcePath));
    assert.equal(
      await refExists(targetRepo, capture),
      false,
      "the cancelled move left the capture it fetched",
    );
    await waitFor(
      async () => !(await refExists(sourceRepo, capture)),
      "the source to drop its capture",
    );
    assert.equal(
      await refExists(targetRepo, `refs/heads/${branch}`),
      false,
      `the cancelled move left ${branch} on the target`,
    );
    assert.equal(
      await refExists(targetRepo, `refs/shigomori/incoming/${branch}`),
      false,
      "the cancelled move left its incoming ref",
    );
    assert.ok(
      !(await gitOut(targetRepo, "worktree", "list", "--porcelain")).includes(
        `branch refs/heads/${branch}`,
      ),
      `the cancelled move left a worktree on ${branch}`,
    );
    assert.equal(existsSync(sourcePath), true, "the source must survive");
  };
  beforeAll(async () => {
    targetConfigBefore = await readShigomoriConfig(targetProjectId);
    await writeProjectConfig(targetProjectId, {
      ...targetConfigBefore,
      defaultBranch: "main",
      scripts: {
        // Waited on, as bash execs a last command, which takes another pid
        // under Git Bash.
        setup: `echo ${SCRIPT_PID} > '${setupPidPath}'; sleep 600 & wait`,
      },
    });
    // So the rollback has to take the branch the move made itself, or a
    // retry would meet it.
    await sm("config", "set", "deleteBranchOnRemove", "false");
  });

  afterAll(async () => {
    await writeProjectConfig(
      targetProjectId,
      targetConfigBefore ?? { defaultBranch: "main" },
    );
    await sm("config", "set", "deleteBranchOnRemove", "true");
  });

  it("cancelMove (pull): the hung setup script dies, the worktree, branch and incoming ref are gone, the source survives, a second cancel finds nothing, and a retry lands", async () => {
    const wtCancelPath = await addWorktree(sourceRepo, "wt-cancel", "cancel1");
    const wtCancelId = worktreeIdFromPath(wtCancelPath);
    writeFileSync(join(wtCancelPath, "draft.txt"), "pull draft\n");
    const cancelledPull = Promise.resolve(
      pullWorktree(
        {
          sourceDeviceId: LISTENER,
          sourceProjectId,
          sourceWorktreeId: wtCancelId,
          sourceIdentity: identity,
          branch: "cancel1",
        },
        pullCtx,
      ),
    );
    cancelledPull.catch(() => {});
    const pullSetupPid = await setupStarted();
    assert.equal(processAlive(pullSetupPid), true);
    const cancelledAt = Date.now();
    assert.deepEqual(
      await runHost(
        syncHandlers.cancelMove({ sourceWorktreeId: wtCancelId }, pullCtx),
      ),
      { cancelled: true },
    );
    await assert.rejects(cancelledPull, /The move was cancelled/);
    assert.ok(
      Date.now() - cancelledAt < 20_000,
      "the cancel took longer than the rollback should",
    );
    await waitFor(() => !processAlive(pullSetupPid), "the setup script to die");
    await landedNothing("cancel1", wtCancelPath);
    assert.deepEqual(
      await runHost(
        syncHandlers.cancelMove({ sourceWorktreeId: wtCancelId }, pullCtx),
      ),
      { cancelled: false },
      "a move that is over is not cancellable",
    );
    const retried = await pullWorktree(
      {
        sourceDeviceId: LISTENER,
        sourceProjectId,
        sourceWorktreeId: wtCancelId,
        sourceIdentity: identity,
        branch: "cancel1",
        runSetup: false,
      },
      pullCtx,
    );
    assert.equal(retried.worktree.branch, "cancel1");
    assert.equal(retried.dirtyApplied, true);
  });

  it("cancelMove (send): the peer's landing is cancelled by the link torn down under it, its setup script dies, the copy goes, and no receipt is kept", async () => {
    const wtCancel2Path = await addWorktree(
      sourceRepo,
      "wt-cancel2",
      "cancel2",
    );
    const wtCancel2Id = worktreeIdFromPath(wtCancel2Path);
    writeFileSync(join(wtCancel2Path, "draft.txt"), "send draft\n");
    const cancelledSend = Promise.resolve(
      sendWorktreeHere(
        {
          targetDeviceId: LISTENER,
          projectId: sourceProjectId,
          worktreeId: wtCancel2Id,
        },
        pullCtx,
      ),
    );
    cancelledSend.catch(() => {});
    const sendSetupPid = await setupStarted();
    assert.deepEqual(
      await runHost(
        syncHandlers.cancelMove({ sourceWorktreeId: wtCancel2Id }, pullCtx),
      ),
      { cancelled: true },
    );
    await assert.rejects(cancelledSend, /The move was cancelled/);
    await waitFor(
      () => !processAlive(sendSetupPid),
      "the peer's setup script to die",
    );
    await waitFor(
      async () =>
        !(await refExists(targetRepo, "refs/heads/cancel2")) &&
        !(await refExists(targetRepo, "refs/shigomori/incoming/cancel2")),
      "the peer to remove the cancelled copy",
      20_000,
    );
    await landedNothing("cancel2", wtCancel2Path);
    await assert.rejects(
      async () =>
        runHost(
          syncHandlers.teardownSource(
            {
              direction: "send",
              deviceId: LISTENER,
              projectId: sourceProjectId,
              worktreeId: wtCancel2Id,
            },
            pullCtx,
          ),
        ),
      /No send recorded/,
      "a cancelled send must leave no receipt to tear the source down on",
    );
  });
});
