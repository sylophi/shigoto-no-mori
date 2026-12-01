// The staged manifest on disk is the source of truth: a terminal `sm update`
// may have staged without this state machine leaving idle.
import path from "node:path";
import * as Option from "effect/Option";
import type {
  StagedManifest,
  UpdaterState,
} from "@shigomori/contracts/schemas";
import { InstallFailureSchema } from "@shigomori/contracts/schemas";
import { type Flavor, flavorNames } from "@shigomori/engine/flavor";
import { dataDir } from "@shared/paths";
import { readJson } from "@shared/jsonFile";
import type { BusyOperations } from "@shigomori/contracts/modules/session";
import { busyRemoteRefusal } from "@shared/busy";
import { log } from "@shared/log";
import { type InstallOutcome, makeBridge } from "./bridge";
import { updateEndpoints } from "./endpoints";
import { codeOf, messageOf } from "@shigomori/engine/errorDocument";
import * as Updater from "@shigomori/engine/Updater";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import { errorMessageOf } from "@shigomori/contracts/errors";

export type UpdaterSeat = {
  readonly flavor: Flavor;
  readonly packaged: boolean;
  readonly version: string;
  readonly cliBinary: () => string;
  readonly noteState: (state: UpdaterState) => void;
  readonly busy: (quitAfter: boolean) => Promise<BusyOperations>;
  // Null for a shell nobody sits at, which refuses as for another device.
  readonly confirmRestart: {
    readonly ask: () => Promise<boolean>;
    readonly isQuitting: () => boolean;
  } | null;
  // Settles once the install has started (or failed to).
  readonly handOff: Effect.Effect<void, unknown, UpdaterServices>;
  readonly quit: () => void;
};

type UpdaterServices = Updater.Updater | FileSystem.FileSystem | Path.Path;

// The quit trails the reply so a peer's link or the window's loopback isn't
// torn down before the caller hears success.
export const QUIT_AFTER_ANSWER_MS = 500;

const CHECK_INTERVAL_MS = 10 * 60 * 1000;
// Staging can download hundreds of MB, and app-ready is when the window loads.
const FIRST_CHECK_DELAY_MS = 60 * 1000;
// Failed checks back off linearly. Counted in ticks, not by the wall clock,
// which a clock step back would hold.
const MAX_BACKOFF_TICKS = 6;
// codesign and ditto have no deadline of their own. A wedged child would pin
// checkInFlight forever.
const STAGE_TIMEOUT_MS = 30 * 60 * 1000;
// The release's build for this machine can reach GitHub minutes after
// another device found it. Counted in tries, so a sleep spends none.
const PURSUIT_SPACING_MS = 30 * 1000;
const PURSUIT_TRIES = 10;

function readyStateFrom(manifest: {
  version: string;
  notes?: string;
  releaseDate?: string;
}): UpdaterState {
  return {
    kind: "ready",
    version: manifest.version,
    notes: manifest.notes,
    releaseDate: manifest.releaseDate ?? null,
  };
}

// held: a data folder move or reset is under way, so nothing starts until the
// restart, or a failed move resumes it.
type Install =
  | { readonly kind: "none" }
  | { readonly kind: "installing" }
  | { readonly kind: "held"; readonly words: string };

export const makeUpdater = (seat: UpdaterSeat) => {
  let state: UpdaterState = { kind: "idle" };
  let install: Install = { kind: "none" };
  let pursuing = false;
  let started = false;
  let checkInFlight = false;
  let failedChecks = 0;
  let ticksToCheck = 1;

  const bridge = makeBridge(seat.version);

  // A hurried quit signals scripts instead of waiting them out, so a slow
  // cleanup cannot hold the update back.
  function isInstallingUpdate(): boolean {
    return install.kind === "installing";
  }

  function refuseUnderHold(): void {
    if (install.kind === "held") throw new Error(install.words);
  }

  function setState(next: UpdaterState): void {
    state = next;
    publish();
  }

  // `updating` while an install is under way or asked for, so every button
  // that would start one waits on it.
  function shownState(): UpdaterState {
    if (install.kind !== "installing" && !pursuing) return state;
    if (
      state.kind === "checking" ||
      state.kind === "downloading" ||
      state.kind === "ready"
    ) {
      return { ...state, updating: true };
    }
    return pursuing ? { kind: "checking", updating: true } : state;
  }

  function publish(): void {
    const shown = shownState();
    seat.noteState(shown);
    // Fire-and-forget: a lost write only stales the CLI's view until the next.
    fork?.(bridge.publishState(shown));
  }

  // Taken so the next start doesn't show it again.
  const takeInstallFailure = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = Updater.updaterFiles(path, dataDir()).installFailure;
    const failure = yield* readJson(file, InstallFailureSchema).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (failure !== null) yield* fs.remove(file).pipe(Effect.ignore);
    return failure;
  });

  const installableStaged = Effect.flatMap(Updater.Updater, (updater) =>
    updater.staged(seat.version),
  ).pipe(Effect.map(Option.getOrNull));

  // Nothing while the updater's layer is down.
  function readInstallableStaged(): Promise<StagedManifest | null> {
    return run === null ? Promise.resolve(null) : run(installableStaged);
  }

  function runningApp(): Updater.Running {
    return {
      version: seat.version,
      arch: process.arch,
      executable: seat.cliBinary(),
      pid: process.pid,
    };
  }

  let fork:
    | ((effect: Effect.Effect<void, never, UpdaterServices>) => void)
    | null = null;
  let run:
    | (<A>(effect: Effect.Effect<A, never, UpdaterServices>) => Promise<A>)
    | null = null;
  function checkForUpdates(): void {
    fork?.(checkInTurn);
  }
  let handles: {
    readonly checks: FiberHandle.FiberHandle<void, never>;
    readonly pursuit: FiberHandle.FiberHandle<void, never>;
  } | null = null;
  let checkInTurn: Effect.Effect<void, never, UpdaterServices> = Effect.void;

  // The engine's cross-process staging lock makes a racing `sm update` safe.
  // Its loser reports "update-in-progress", treated as a skip.
  // Re-checks after staging keep "ready" up: the engine keeps the staged
  // bundle until a newer one is verified or the feed confirms there is none.
  const stage = (shown: UpdaterState | null) =>
    Effect.flatMap(Updater.Updater, (updater) =>
      updater.stage({
        running: runningApp(),
        ...updateEndpoints(),
        unkept: pursuing,
        // The renderer collapses "verifying" into downloading.
        progress: (progress) =>
          Effect.sync(() => {
            if (
              shown === null &&
              (progress.phase === "downloading" ||
                progress.phase === "verifying") &&
              state.kind !== "downloading"
            ) {
              setState({ kind: "downloading", version: progress.version });
            }
          }),
      }),
    ).pipe(Effect.timeout(STAGE_TIMEOUT_MS));

  // A call turned away leaves the flag to the check under way.
  const runCheck: Effect.Effect<void, never, UpdaterServices> = Effect.suspend(
    () =>
      !started ||
      install.kind === "held" ||
      checkInFlight ||
      state.kind === "downloading"
        ? Effect.void
        : check,
  );

  const check: Effect.Effect<void, never, UpdaterServices> = Effect.gen(
    function* () {
      checkInFlight = true;
      const shown = state.kind === "ready" ? state : null;
      if (shown === null) setState({ kind: "checking" });
      const staged = yield* Effect.result(stage(shown));
      let next: UpdaterState;
      if (Result.isSuccess(staged)) {
        next =
          staged.success.status === "staged"
            ? readyStateFrom(staged.success)
            : { kind: "idle" };
      } else if (codeOf(staged.failure) === "update-in-progress") {
        next = shown ?? { kind: "idle" };
      } else {
        next = { kind: "error", message: messageOf(staged.failure) };
      }
      const failed = next.kind === "error";
      if (next.kind === "error") log.warn(`[updater] ${next.message}`);
      if (failed) {
        const onDisk = yield* installableStaged;
        if (onDisk !== null) next = readyStateFrom(onDisk);
      }
      setState(next);
      if (!failed) failedChecks = 0;
      else if (!pursuing) failedChecks += 1;
      ticksToCheck = failed ? Math.min(failedChecks + 1, MAX_BACKOFF_TICKS) : 1;
    },
  ).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        checkInFlight = false;
      }),
    ),
  );

  // Resets a stale "ready" to idle rather than leave a dead restart button.
  async function hasInstallableStaged(): Promise<boolean> {
    if ((await readInstallableStaged()) !== null) return true;
    if (state.kind === "ready") setState({ kind: "idle" });
    return false;
  }

  // Checks the disk manifest, not this process's possibly stale state. An
  // unattended install cannot confirm, so a busy host throws the refusal.
  async function installUpdate(unattended: boolean): Promise<InstallOutcome> {
    refuseUnderHold();
    if (isInstallingUpdate()) return "installing";
    if (!(await hasInstallableStaged())) return "nothing-staged";
    const confirm = seat.confirmRestart;
    if (unattended || confirm === null) {
      const refusal = busyRemoteRefusal(await seat.busy(true), "restart");
      if (refusal !== null) throw new Error(refusal);
    } else {
      if (!(await confirm.ask())) return "declined";
      // The dialog can sit open arbitrarily long. Quitting with nothing
      // staged would be a quit the installer can't follow with a relaunch.
      if (isInstallingUpdate()) return "installing";
      if (!(await hasInstallableStaged())) return "nothing-staged";
      if (confirm.isQuitting()) return "declined";
    }
    refuseUnderHold();
    if (isInstallingUpdate()) return "installing";
    install = { kind: "installing" };
    publish();
    try {
      // Quitting on an install that failed to start would leave nothing to
      // bring the app back.
      const handedOff =
        run === null
          ? Result.fail(new Error("The updater isn't running."))
          : await run(Effect.result(seat.handOff));
      if (Result.isFailure(handedOff)) throw handedOff.failure;
    } catch (err) {
      install = { kind: "none" };
      setState({
        kind: "error",
        message: errorMessageOf(err),
      });
      // The caller reads success as "restarting", so the failure rides back.
      throw err;
    }
    // Quit trails the answer so the caller doesn't see a dropped session.
    // `install` blocks a second run in the gap.
    setTimeout(seat.quit, QUIT_AFTER_ANSWER_MS);
    return "installing";
  }

  // A check already running may have asked before the release was out, so
  // it is waited out and followed by one of this's own.
  const pursue = (unattended: boolean) =>
    Effect.suspend(() => {
      let checked = false;
      return Effect.gen(function* () {
        if (!checked || (yield* installableStaged) === null) {
          checked = true;
          if (handles !== null) yield* FiberHandle.awaitEmpty(handles.checks);
          yield* checkInTurn;
        }
        return yield* Effect.promise(() =>
          installUpdate(unattended).then(
            (outcome) => outcome !== "nothing-staged",
            () => false,
          ),
        );
      }).pipe(
        Effect.repeat({
          until: (done) => done,
          schedule: Schedule.spaced(PURSUIT_SPACING_MS).pipe(
            Schedule.upTo({ times: PURSUIT_TRIES - 1 }),
          ),
        }),
      );
    }).pipe(
      Effect.tap((done) =>
        Effect.sync(() => {
          if (!done) log.warn("[updater] gave up on the update asked for");
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          pursuing = false;
          publish();
        }),
      ),
      Effect.asVoid,
    );

  // Answers once the update is asked for, so the caller never waits on a
  // download.
  async function updateNow(unattended: boolean): Promise<void> {
    refuseUnderHold();
    if (isInstallingUpdate() || pursuing) return;
    if (!started) throw new Error("This build doesn't update itself.");
    if (unattended) {
      const refusal = busyRemoteRefusal(await seat.busy(false), "restart");
      if (refusal !== null) throw new Error(refusal);
    }
    refuseUnderHold();
    if (isInstallingUpdate() || pursuing || handles === null) return;
    pursuing = true;
    publish();
    fork?.(Effect.asVoid(FiberHandle.run(handles.pursuit, pursue(unattended))));
  }

  // Returns the version an install under way restarts into ("" when not
  // known). The bridge keeps answering `sm update` with these words.
  async function hold(input: {
    readonly for: "move" | "reset";
  }): Promise<string | null> {
    if (isInstallingUpdate()) {
      return state.kind === "ready" ? state.version : "";
    }
    install = {
      kind: "held",
      words:
        input.for === "move"
          ? "The data folder is being moved. The update can install once the app has restarted."
          : "The app is being reset. The update can install once it has restarted.",
    };
    // Held first, so its install can't start while it is ended.
    if (handles !== null) {
      await Effect.runPromise(
        Effect.andThen(
          FiberHandle.clear(handles.pursuit),
          FiberHandle.clear(handles.checks),
        ),
      );
    }
    if (state.kind === "checking" || state.kind === "downloading") {
      state = { kind: "idle" };
    }
    publish();
    return null;
  }

  function resume(): void {
    if (install.kind === "held") install = { kind: "none" };
  }

  function currentUpdaterState(): UpdaterState {
    return shownState();
  }

  const updaterCalls = {
    check: async () => checkForUpdates(),
    install: async (unattended: boolean) =>
      void (await installUpdate(unattended)),
    update: updateNow,
    hold,
    resume: async () => resume(),
  };

  // A dev build publishes "unsupported" so `sm update` doesn't wait on a
  // bridge that will never start.
  const layer = Layer.effectDiscard(
    Effect.gen(function* () {
      const runFork = yield* FiberSet.makeRuntime<UpdaterServices>();
      const runPromise = yield* FiberSet.makeRuntimePromise<UpdaterServices>();
      fork = (effect) => void runFork(effect);
      run = runPromise;
      const checks = yield* FiberHandle.make<void, never>();
      // Awaited, not joined: a skipped check's fiber is already interrupted,
      // and a join would end the periodic loop for good.
      checkInTurn = FiberHandle.run(checks, runCheck, {
        onlyIfMissing: true,
      }).pipe(Effect.flatMap(Fiber.await), Effect.asVoid);
      handles = { checks, pursuit: yield* FiberHandle.make<void, never>() };
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          fork = null;
          run = null;
          handles = null;
          checkInTurn = Effect.void;
        }),
      );
      const { feedUrl, releasesUrl } = updateEndpoints();
      const names = flavorNames(seat.flavor);
      const standIn = names.debuggable && Boolean(feedUrl || releasesUrl);
      if (!seat.packaged || (!names.updates && !standIn)) {
        setState({ kind: "unsupported" });
        return;
      }
      started = true;
      // On boot, so `sm update` doesn't take this run for the last one.
      publish();
      yield* bridge.serve({
        install: () => installUpdate(false),
        failed: (error) => {
          const message = `Couldn't read the update request: ${Updater.causeText(error)}`;
          // Once, not on every poll it keeps failing.
          if (state.kind === "error" && state.message === message) return;
          log.warn(`[updater] ${message}`);
          setState({ kind: "error", message });
        },
      });
      yield* Effect.forkScoped(
        Effect.gen(function* () {
          // Seed from disk before any network work: an earlier staged update
          // is ready immediately.
          const staged = yield* installableStaged;
          if (staged !== null) setState(readyStateFrom(staged));
          // Shown over a staged update until the first check, once.
          const failure = yield* takeInstallFailure;
          if (failure !== null) {
            log.warn(`[updater] the last install failed: ${failure.message}`);
            setState({
              kind: "error",
              message: failure.message,
              install: true,
            });
          }
          yield* Effect.sleep(FIRST_CHECK_DELAY_MS);
          yield* checkInTurn;
          return yield* Effect.forever(
            Effect.sleep(CHECK_INTERVAL_MS).pipe(
              Effect.andThen(
                Effect.suspend(() => {
                  ticksToCheck -= 1;
                  return ticksToCheck <= 0 ? checkInTurn : Effect.void;
                }),
              ),
            ),
          );
        }),
      );
    }),
  );

  return {
    layer,
    calls: updaterCalls,
    isInstallingUpdate,
    currentUpdaterState,
    releaseBridge: bridge.release,
  };
};
