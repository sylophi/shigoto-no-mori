// The device registry is the one double, and the mirror engine a recording
// stand-in. Both "devices" share one process and data dir, separated by the
// direct wire. Every worktree is named with -p: a landed copy keeps its
// source's folder name, which would be ambiguous across the two projects.
import { LOOPBACK_FILE } from "@shigomori/contracts/link";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "@shigomori/engine/canonicalPath";
import * as Schema from "effect/Schema";
import type { DeviceInfo } from "@shigomori/contracts/hubProtocol";
import {
  ControlTransferResultSchema,
  controlContract,
} from "@shigomori/contracts/modules/control";
import {
  mirrorContract,
  type MirrorGitStatus,
} from "@shigomori/contracts/modules/mirror";
import { projectsContract } from "@shigomori/contracts/modules/projects";
import { worktreeDataContract } from "@shigomori/contracts/modules/worktreeData";
import { syncContract } from "@shigomori/contracts/modules/sync";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import { hostContext, runHost } from "./lib/hostRuntime.mts";
import type { HostServices } from "@host/process/services";
import type { HandlerContext } from "@shared/ipc/transport";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import { loose } from "@shigomori/contracts/schemas/loose";
import { strict } from "@shigomori/contracts/schemas/strict";
import { controlHandlers, controlTransfers } from "@host/ipc/modules/control";
import { mirrorHandlers, mirrorViews } from "@host/ipc/modules/mirror";
import { MirrorEngine } from "@host/mirror/MirrorEngine";
import { projectsHandlers } from "@host/ipc/modules/projects";
import { worktreeDataHandlers } from "@host/ipc/modules/worktreeData";
import { syncHandlers, syncViews } from "@host/ipc/modules/sync";
import { worktreesHandlers } from "@host/ipc/modules/worktrees";
import * as HostAccount from "@host/lib/HostAccount";
import * as Loopback from "@host/socket/Loopback";
import * as HostRpc from "@host/socket/hostRpc";
import * as Views from "@host/lib/Views";
import * as HostPushes from "@host/lib/HostPushes";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { type CliResult, makeTracker } from "./lib/checkKit.mts";
import { afterAll, beforeAll, it } from "vitest";
import { cliSandbox } from "./lib/cliSandbox.mts";
import { bootDirectWire, DIALER, LISTENER } from "./lib/directBoot.mts";
import { recordingMirror } from "./lib/mirrorFakes.mts";
import {
  standInAccount,
  standInDeviceId,
  standInMirror,
  standInPeers,
} from "./lib/hostStandIns.mts";

const fixture = cliSandbox("sm-control-check-");
const { dataDir, gitOut, runCli, sm } = fixture;
const { addWorktree, projectIdOf } = fixture;
const loopbackFile = join(dataDir, LOOPBACK_FILE);

async function startLoopback() {
  const host = await hostContext();
  const scope = Scope.makeUnsafe();
  await runHost(
    Layer.buildWithScope(
      Layer.unwrap(
        Effect.map(Effect.context<HostServices>(), (services) =>
          Loopback.layer({
            deviceId: DIALER,
            appVersion: "9.9.9",
            file: () => loopbackFile,
          }).pipe(
            Layer.provide(
              HostRpc.handlers(
                controlContract,
                controlHandlers,
                controlTransfers,
              ),
            ),
            Layer.provide(
              Layer.succeed(HostRpc.HostGraph, Effect.succeed(services)),
            ),
          ),
        ),
      ).pipe(
        Layer.provide(
          Layer.mergeAll(
            StoreChanges.layer,
            HostPushes.layer,
            Views.layer,
          ).pipe(Layer.provideMerge(Layer.succeedContext(host))),
        ),
      ),
      scope,
    ),
  );
  return () => Effect.runPromise(Scope.close(scope, Exit.void));
}

const finalDoc = (result: CliResult) =>
  result.docs.findLast((doc) => typeof doc.ok === "boolean");

const TransferDocSchema = strict(
  Schema.Struct({
    ...ControlTransferResultSchema.struct.fields,
    ok: Schema.Literal(true),
    caveats: Schema.Array(Schema.String),
  }),
);
const RefusalDocSchema = Schema.Struct({
  ok: Schema.Literal(false),
  code: Schema.optional(Schema.String),
  error: Schema.String,
});
const decodeTransferDoc = Schema.decodeUnknownSync(TransferDocSchema);
const transferDoc = (result: CliResult) => decodeTransferDoc(finalDoc(result));
const refusalDoc = Schema.decodeUnknownSync(RefusalDocSchema);
const looseRows = Schema.decodeUnknownSync(
  Schema.Array(loose(Schema.Struct({ id: Schema.String }))),
);

async function refused(args: string[], code: string) {
  const result = await runCli(args);
  assert.equal(result.code, 1, `sm ${args.join(" ")} should exit 1`);
  const doc = refusalDoc(finalDoc(result));
  assert.equal(doc.code, code, `sm ${args.join(" ")}: ${doc.error}`);
}

const registered = (deviceId: string, name: string): DeviceInfo => ({
  deviceId,
  name,
  platform: "darwin",
  icon: "laptop",
  createdAt: 1,
  lastSeenAt: null,
  online: true,
});

const allowControl = () =>
  runHost(
    Effect.flatMap(HostAccount.HostAccount, (account) =>
      account.set({
        accountId: "account",
        acceptsCommands: true,
      }),
    ),
  );

function fakeMirrorEngine() {
  const state: { git: MirrorGitStatus["status"] } = { git: "following" };
  const { impl, terminated } = recordingMirror({
    gitStatus: () => ({ status: state.git, detail: "" }),
    refreshGit: () => Effect.succeed({ status: state.git, detail: "" }),
  });
  return { state, terminated, impl };
}

const { track, teardown } = makeTracker();
afterAll(async () => {
  await teardown();
  await fixture.remove();
});

let sourceRepo: string;
let mirrorPath: string;
let targetProjectId: string;
let sourceProjectId: string;
let engine: ReturnType<typeof fakeMirrorEngine>;
let peerOwns: string;

beforeAll(async () => {
  await fixture.buildSm();

  sourceRepo = await fixture.initRepo("source");
  await fixture.commitFile(sourceRepo, "readme.txt", "base\n", "base");
  const targetRepo = await fixture.cloneRepo(sourceRepo, "target");
  mirrorPath = await addWorktree(
    sourceRepo,
    "wt-mirror",
    "feat-mirror",
    "m.txt",
  );

  await fixture.useCli();
  // Target first: the peer's identity scan takes the first registry match,
  // which must be the peer's own checkout.
  targetProjectId = await projectIdOf(targetRepo);
  sourceProjectId = await projectIdOf(sourceRepo);

  engine = fakeMirrorEngine();
  const listenerEngine = fakeMirrorEngine();
  listenerEngine.state.git = "synced";
  standInMirror(engine.impl);
  const onListener =
    <I, A, E, R>(
      run: (input: I, ctx: HandlerContext) => Effect.Effect<A, E, R>,
    ) =>
    (input: I, ctx: HandlerContext) =>
      run(input, ctx).pipe(
        Effect.provideService(MirrorEngine, listenerEngine.impl),
      );
  const listenerMirror: EffectHandlers<
    typeof mirrorContract,
    HandlerContext,
    HostServices
  > = {
    list: onListener(mirrorHandlers.list),
    stop: onListener(mirrorHandlers.stop),
    pause: onListener(mirrorHandlers.pause),
    resume: onListener(mirrorHandlers.resume),
    setIgnores: onListener(mirrorHandlers.setIgnores),
    history: onListener(mirrorHandlers.history),
    openStream: mirrorHandlers.openStream,
    gitState: onListener(mirrorHandlers.gitState),
    applyGitState: onListener(mirrorHandlers.applyGitState),
    resetStaleSizes: onListener(mirrorHandlers.resetStaleSizes),
  };
  const listenerMirrorViews: ViewHandlers<typeof mirrorContract, HostServices> =
    {
      ...mirrorViews,
      startTo: (input) =>
        mirrorViews
          .startTo(input)
          .pipe(Stream.provideService(MirrorEngine, listenerEngine.impl)),
    };
  const { listener, toListener } = await bootDirectWire(track, {
    contracts: [
      [syncContract, syncHandlers, syncViews],
      [worktreesContract, worktreesHandlers],
      [projectsContract, projectsHandlers],
      [mirrorContract, listenerMirror, listenerMirrorViews],
      [worktreeDataContract, worktreeDataHandlers],
    ],
  });
  listener.setAccepts(true);
  const registry = [
    registered(DIALER, "Agent Box"),
    registered(LISTENER, "Studio Mac"),
  ];
  // Both devices read one registry, so the peer's projects:list holds both.
  peerOwns = targetProjectId;
  standInAccount({
    listDevices: Effect.succeed(registry),
    directPeers: Effect.sync(() => ({
      [LISTENER]: {
        acceptsCommands: listener.acceptsCommands(),
        sharesData: listener.sharesData(),
      },
    })),
  });
  standInPeers({
    ...toListener,
    invoke: (deviceId, channel, input) =>
      Effect.map(toListener.invoke(deviceId, channel, input), (result) =>
        channel === "projects:list"
          ? // Loose: the host under test gets the peer's rows as sent.
            looseRows(result).toSorted(
              (a, b) => Number(b.id === peerOwns) - Number(a.id === peerOwns),
            )
          : result,
      ),
  });
  standInDeviceId(DIALER);
  track(await startLoopback());
});

it("unmirror of a mirror run here is refused until the follower reports synced, then removes the peer's copy and never the original", async () => {
  const mirrored = transferDoc(
    await sm("worktrees", "mirror", "wt-mirror", "-p", "source"),
  );
  assert.ok(typeof mirrored.session === "string");
  assert.equal(existsSync(join(mirrored.worktree.path, "m.txt")), true);

  await refused(
    ["worktrees", "unmirror", "wt-mirror", "-p", "source"],
    "stop-unconfirmed",
  );
  assert.equal(
    engine.terminated.includes(mirrored.session),
    false,
    "a refused stop ends nothing",
  );
  engine.state.git = "synced";
  await sm("worktrees", "unmirror", "wt-mirror", "-p", "source");
  assert.equal(engine.terminated.includes(mirrored.session), true);
  assert.equal(
    existsSync(mirrored.worktree.path),
    false,
    "stopping removes the copy on the peer",
  );
  assert.equal(existsSync(mirrorPath), true, "and never the original");
});

it("unmirror of a mirror --from of the peer's primary removes the copy here and leaves the primary on its branch at its commit", async () => {
  peerOwns = sourceProjectId;
  await allowControl();
  const primaryMainBefore = await gitOut(sourceRepo, "rev-parse", "HEAD");
  const fromPrimary = transferDoc(
    await sm(
      "worktrees",
      "mirror",
      "source",
      "-p",
      "target",
      "--from",
      "Studio Mac",
    ),
  );
  assert.equal(
    fromPrimary.worktree.isPrimary,
    false,
    "the copy is a worktree, never this device's checkout",
  );
  assert.equal(
    await gitOut(fromPrimary.worktree.path, "rev-parse", "HEAD"),
    primaryMainBefore,
  );
  await sm("worktrees", "unmirror", fromPrimary.worktree.path);
  assert.equal(
    existsSync(fromPrimary.worktree.path),
    false,
    "stopping removes the copy here",
  );
  assert.equal(
    await gitOut(sourceRepo, "rev-parse", "HEAD"),
    primaryMainBefore,
  );
  assert.equal(
    await gitOut(sourceRepo, "symbolic-ref", "HEAD"),
    "refs/heads/main",
    "the peer's primary must stay on its branch",
  );
});
