import { flavor } from "./flavor";
import { join } from "node:path";
import {
  app,
  MessageChannelMain,
  type UtilityProcess,
  utilityProcess,
} from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { answerWithin } from "@shigomori/engine/liveness";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import { WebSocket as WsWebSocket } from "ws";
import { ShellCallsGroup } from "@shigomori/contracts/link";
import { runtimeContract } from "@shigomori/contracts/modules/runtime";
import { sessionContract } from "@shigomori/contracts/modules/session";
import {
  type HostFailureSchema,
  shellCallsContract,
} from "@shigomori/contracts/modules/shellCalls";
import { clientSetting, type UpdaterState } from "@shigomori/contracts/schemas";
import {
  type HostAddressSchema,
  type HostRestartReasonSchema,
  windowContract,
} from "@shigomori/contracts/modules/window";
import type { Handlers } from "@shigomori/contracts/types";
import type { HandlerContext } from "@shared/ipc/transport";
import { effectClient } from "@shared/ipc/effectClient";
import { log } from "@shared/log";
import { rendererSchemeOrigin } from "@shared/packaging/rendererScheme.mts";
import { connectHost } from "@shared/remote/hostLink";
import { HOST_FACTS_FLAG, type HostFacts } from "@shared/hostFacts";
import { appPlace } from "./electron/appPlace";
import { migrationFailed, noteMigration } from "./electron/migration";
import { showMoveFailed } from "./electron/moveFailed";
import { relaunchAppUnattended } from "./electron/relaunch";
import { onGuide } from "./electron/guide";
import {
  currentUpdaterState,
  releaseUpdaterBridge,
  updaterCalls,
} from "./electron/updater";
import {
  accountHandlers,
  accountReported,
  commandSwitchForHost,
  deviceStoreKey,
} from "./electron/account";
import {
  patchClientConfig,
  readClientConfigSync,
} from "./electron/clientConfig";
import { makePortServer } from "./ipc/ShellLink";
import { broadcastAll } from "./ipc/register";
import { createShellRegistrar } from "./ipc/shellRegistrar";
import { beats, busyWithin, watchHost } from "./core/host/watchdog";
import { lastEndedSpans, restartDetail } from "./core/host/restartLog";
import { type HostBeat, isHostBeat } from "@shared/hostBeat";

type Address = typeof HostAddressSchema.Type;

// shellToken is kept in the main process and never handed to windows.
type Reported = Address & { readonly shellToken: string };

function deferred<A>(): {
  promise: Promise<A>;
  resolve: (value: A) => void;
  settled: () => boolean;
} {
  let resolve!: (value: A) => void;
  let settled = false;
  const promise = new Promise<A>((settle) => {
    resolve = (value) => {
      settled = true;
      settle(value);
    };
  });
  return { promise, resolve, settled: () => settled };
}

export type HostFailure = typeof HostFailureSchema.Type;

function hostFacts(): HostFacts {
  return {
    ...appPlace(),
    appVersion: app.getVersion(),
    userDataPath: app.getPath("userData"),
    logsPath: app.getPath("logs"),
    rendererOrigin: rendererSchemeOrigin(flavor),
    flavor,
  };
}

const QUIT_DEADLINE_MS = 15_000;
const WATCH_EVERY = "10 seconds";
const SILENT_LIMIT_S = 30;
// Startup allows a longer silence window because store import can block.
const START_SILENT_LIMIT_S = 60;
const START_STALLS_ALLOWED = 1;
const KILL_GRACE_MS = 5_000;
const BUSY_DEADLINE = "3 seconds";
const CRASH_WINDOW_MS = 60_000;
const CRASHES_ALLOWED = 3;
type HostBusy = Effect.Success<ReturnType<ReturnType<typeof host>["busy"]>>;
const IDLE: HostBusy = {
  runningScripts: 0,
  inflightDeletes: 0,
  inflightMoves: 0,
  engineChanges: [],
  busyTerminals: 0,
  queuedMoves: 0,
};

let child: UtilityProcess | null = null;
let quitting = false;
let windowFocused = false;
type PortServer = Effect.Success<ReturnType<typeof makePortServer>>;
let server: PortServer | null = null;
let started = false;
let crashes: number[] = [];
let address = deferred<Reported>();
let reportedDeviceId: string | undefined;
let onFailed: (failure: HostFailure) => void = () => {};
// Holds a failed migration host parked until the user clicks Retry.
let parkedExit: Promise<void> | null = null;
let nextPark = deferred<void>();
let restarting: Promise<void> | null = null;
let upHost: UtilityProcess | null = null;
let startStalls = 0;
let stalledOut: UtilityProcess | null = null;
type Held = {
  lastBeat: { readonly at: number; readonly beat: HostBeat } | null;
  stoppedFor: HostRestartReason | null;
};
type HostRestartReason = typeof HostRestartReasonSchema.Type;
const held = new WeakMap<UtilityProcess, Held>();
let restartedFor: HostRestartReason | null = null;
let runFork: (effect: Effect.Effect<unknown>) => void = () => {};

function noteStop(running: UtilityProcess, why: string): void {
  log.warn(`[host] ${why}`);
  const beat = held.get(running)?.lastBeat ?? null;
  const now = performance.now();
  void lastEndedSpans(app.getPath("logs")).then((ended) => {
    for (const line of restartDetail({ beat, now, ended })) log.info(line);
  });
}

function stopSilent(running: UtilityProcess, seconds: number): void {
  const state = held.get(running);
  const reason: HostRestartReason = { kind: "silent", seconds };
  if (state !== undefined) state.stoppedFor = reason;
  noteStop(running, `silent for ${seconds} s, stopping it`);
  killHard(running);
}

let dialed: ReturnType<typeof connectHost> | undefined;
const link = () =>
  (dialed ??= connectHost({
    address: () =>
      address.promise.then(({ shellToken, ...rest }) => ({
        ...rest,
        token: shellToken,
      })),
    appVersion: app.getVersion(),
    // ws sends no Origin header, which the loopback listener admits.
    openSocket: (url) => new WsWebSocket(url),
  }));
export const host = () => effectClient(sessionContract, link());

function tell(said: Effect.Effect<unknown, unknown>): void {
  runFork(
    said.pipe(
      Effect.catch((error) =>
        Effect.sync(() => log.warn("[host] could not tell the host:", error)),
      ),
    ),
  );
}

const registrar = createShellRegistrar();
const shellCalls: Handlers<typeof shellCallsContract, HandlerContext> = {
  ready: (reported) => {
    upHost = child;
    startStalls = 0;
    reportedDeviceId = reported.deviceId;
    address.resolve(reported);
    if (restartedFor !== null) {
      broadcastAll(windowContract, "hostRestarted", restartedFor);
      restartedFor = null;
    }
    if (started) {
      link().reconnect();
    } else {
      started = true;
    }
    tell(host().acceptsCommands(commandSwitchForHost()));
    tell(host().windowFocused(windowFocused));
    tell(host().updaterState(currentUpdaterState()));
    const watched = child;
    if (watched !== null) {
      runFork(
        watchHost({
          probe: host().busy(),
          every: WATCH_EVERY,
          limit: `${SILENT_LIMIT_S} seconds`,
          watching: () => child === watched && !quitting,
          silent: () => stopSilent(watched, SILENT_LIMIT_S),
        }),
      );
    }
  },
  failed: (failure) => {
    if (migrationFailed(failure)) {
      const failing = child;
      parkedExit = new Promise((resolve) => {
        if (failing === null) resolve();
        else failing.once("exit", () => resolve());
      });
      nextPark.resolve();
      return;
    }
    onFailed(failure);
  },
  migration: (progress) => noteMigration(progress),
  relaunch: () => relaunchAppUnattended(),
  moveFailed: ({ reason }) => showMoveFailed(reason),
  updaterCheck: () => updaterCalls.check(),
  updaterInstall: ({ unattended }) => updaterCalls.install(unattended),
  updaterUpdate: ({ unattended }) => updaterCalls.update(unattended),
  holdUpdater: (input) => updaterCalls.hold(input),
  resumeUpdater: () => updaterCalls.resume(),
  stopUpdaterBridge: () => releaseUpdaterBridge(),
  guide: ({ session: token, action }) =>
    onGuide((guide) => guide.drive(token, action)),
  setAcceptsCommands: (enabled) =>
    accountHandlers.setAcceptsCommands(enabled, null),
  account: (state) => accountReported(state),
  deviceStoreKey: () => deviceStoreKey(),
  keepReachable: () => clientSetting(readClientConfigSync(), "keepReachable"),
  setKeepReachable: async (on) => {
    await patchClientConfig({ keepReachable: on }, []);
  },
};

function killHard(running: UtilityProcess): void {
  const pid = running.pid;
  let exited = false;
  running.once("exit", () => {
    exited = true;
  });
  running.kill();
  if (pid === undefined) return;
  setTimeout(() => {
    if (exited) return;
    log.warn(`[host] ${pid} did not exit when asked, killing it`);
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Gone meanwhile.
    }
  }, KILL_GRACE_MS).unref();
}

function fork(): void {
  const { port1, port2 } = new MessageChannelMain();
  const forked = utilityProcess.fork(
    join(__dirname, "host.js"),
    [`${HOST_FACTS_FLAG}${JSON.stringify(hostFacts())}`],
    { serviceName: "Shigoto no Mori Host", stdio: "pipe" },
  );
  child = forked;
  const state: Held = { lastBeat: null, stoppedFor: null };
  held.set(forked, state);
  for (const stream of [forked.stdout, forked.stderr]) {
    stream?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n")) {
        if (line !== "") console.log(`[host] ${line}`);
      }
    });
  }
  if (server !== null) void Effect.runPromise(server.attach(port1, null));
  forked.postMessage(null, [port2]);
  const beat = beats();
  forked.on("message", (message: unknown) => {
    if (isHostBeat(message)) {
      state.lastBeat = { at: performance.now(), beat: message };
    }
    beat.beat();
  });
  runFork(
    watchHost({
      probe: beat.next,
      every: WATCH_EVERY,
      limit: `${START_SILENT_LIMIT_S} seconds`,
      watching: () =>
        child === forked &&
        upHost !== forked &&
        !quitting &&
        parkedExit === null,
      silent: () => {
        startStalls += 1;
        if (startStalls > START_STALLS_ALLOWED) {
          stalledOut = forked;
          const message = `The host stopped responding while it started, ${startStalls} times in a row.`;
          log.error(`[host] ${message}`);
          killHard(forked);
          onFailed({ message, store: null });
          return;
        }
        stopSilent(forked, START_SILENT_LIMIT_S);
      },
    }),
  );
  forked.once("exit", (code) => {
    if (child === forked) child = null;
    if (quitting || parkedExit !== null) return;
    if (stalledOut === forked) return;
    if (state.stoppedFor === null) {
      noteStop(forked, `exited unasked (code ${code})`);
    }
    // Only replace a settled address so callers waiting on an unready host wait
    // for its successor.
    if (address.settled()) address = deferred<Reported>();
    const now = performance.now();
    crashes = [...crashes.filter((at) => at >= now - CRASH_WINDOW_MS), now];
    if (crashes.length > CRASHES_ALLOWED) {
      onFailed({
        message: `The host stopped ${crashes.length} times in a minute.`,
        store: null,
      });
      return;
    }
    restartedFor = state.stoppedFor ?? { kind: "exited", code };
    log.warn("[host] starting it again");
    fork();
  });
}

export function restartParkedHost(): Promise<void> {
  restarting ??= nextPark.promise
    .then(() => parkedExit)
    .then(() => {
      parkedExit = null;
      nextPark = deferred<void>();
      restarting = null;
      crashes = [];
      // Manual retry should not show an unexpected-restart banner.
      restartedFor = null;
      if (!quitting) fork();
    });
  return restarting;
}

export const hostRuntime = () => effectClient(runtimeContract, link());

export const letHostGo = (): Promise<void> => Effect.runPromise(stop(true));

// A host whose quit-bound busy ask went unanswered is killed on quit.
let unanswered: UtilityProcess | null = null;
export const hostBusy = (quitAfter: boolean) =>
  Effect.suspend(() => {
    const asked = child;
    return busyWithin(host().busy(), BUSY_DEADLINE).pipe(
      Effect.tap((busy) =>
        Effect.sync(() => {
          if (quitAfter) unanswered = Option.isNone(busy) ? asked : null;
        }),
      ),
      Effect.map(Option.getOrElse(() => IDLE)),
    );
  });
export const hostBusyAgain = Effect.suspend(() =>
  busyWithin(host().busy(), BUSY_DEADLINE),
);

export const isQuitting = (): boolean => quitting;

export function hostAddress(): Promise<Address> {
  return address.promise.then(({ port, token, deviceId }) => ({
    port,
    token,
    deviceId,
  }));
}

class HostUnreportedError extends Schema.TaggedError<HostUnreportedError>()(
  "HostUnreportedError",
  {},
) {
  override get message(): string {
    return "No host came up to say which device this is.";
  }
}

export const hostDeviceId = (): Promise<string> =>
  reportedDeviceId !== undefined
    ? Promise.resolve(reportedDeviceId)
    : Effect.runPromise(
        Effect.promise(hostAddress).pipe(
          Effect.timeoutOrElse({
            duration: CRASH_WINDOW_MS,
            orElse: () => Effect.fail(new HostUnreportedError()),
          }),
          Effect.map((reported) => reported.deviceId),
        ),
      );

export function noteUpdaterState(state: UpdaterState): void {
  if (child !== null) tell(host().updaterState(state));
}

export function noteWindowFocused(focused: boolean): void {
  if (focused === windowFocused) return;
  windowFocused = focused;
  if (child !== null) tell(host().windowFocused(focused));
}

// Sent even when switching between our own windows so the host refreshes rows.
export function noteWindowGainedFocus(): void {
  windowFocused = true;
  if (child !== null) tell(host().windowFocused(true));
}

const stop = (hurried: boolean) =>
  Effect.suspend(() => {
    quitting = true;
    const running = child;
    if (running === null) return Effect.void;
    const exited = new Promise<void>((resolve) =>
      running.once("exit", () => resolve()),
    );
    if (unanswered === running) {
      running.kill();
      return Effect.promise(() => exited);
    }
    return Effect.gen(function* () {
      // Forked outside the closing hold scope.
      yield* host()
        .quit({ hurried })
        .pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              log.warn("[quit] the host did not take the quit:", error),
            ),
          ),
          Effect.forkChild,
        );
      const exitedInTime = yield* answerWithin(
        Effect.promise(() => exited),
        QUIT_DEADLINE_MS,
      );
      if (Option.isNone(exitedInTime)) running.kill();
    });
  });

export const layer = (options: {
  readonly failed: (failure: HostFailure) => void;
  readonly hurried: () => boolean;
}) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      onFailed = options.failed;
      runFork = yield* FiberSet.makeRuntime<never>();
      registrar.serve(shellCallsContract, shellCalls);
      server = yield* makePortServer(registrar, ShellCallsGroup);
      yield* Effect.acquireRelease(Effect.sync(fork), () =>
        stop(options.hurried()),
      );
    }),
  );
