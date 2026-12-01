import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Result from "effect/Result";
import type * as Scope from "effect/Scope";
import {
  BACKOFF_LADDER_MS,
  makeWake,
  restartSchedule,
  type Wake,
  wakeable,
} from "@shared/remote/ladder";
import { coreOutdatedOf } from "@shared/remote/greeting";
import { LinkRefusedError } from "@colibrii/sdk";
import { errorMessageOf, type OutdatedSide } from "@shigomori/contracts/errors";
import type { HubStatus } from "@shigomori/contracts/modules/hub";
import { elapsedMillisUnsafe } from "@shigomori/engine/elapsed";
import { log } from "@shared/log";

type DirectKeeperDeps = {
  dial(deviceId: string): Effect.Effect<unknown, unknown>;
  onCoreOutdatedChange(): void;
};

const coreVerdictOf = (error: unknown): OutdatedSide | null =>
  error instanceof LinkRefusedError &&
  error.by === "app" &&
  error.appRefusal !== undefined
    ? coreOutdatedOf(error.appRefusal)
    : null;

export type DirectKeeper = {
  reconcile(online: readonly string[]): void;
  peerDropped(deviceId: string): void;
  unavailableReason(deviceId: string): string | null;
  coreOutdated(): HubStatus["peerCoreOutdated"];
  dialNow(): void;
};

type PeerState = {
  loop: Fiber.Fiber<never> | null;
  dropped: Deferred.Deferred<void> | null;
  lastFailure: string | null;
  coreOutdated: OutdatedSide | null;
  failures: number;
  wake: Wake;
};

export const make = (
  deps: DirectKeeperDeps,
): Effect.Effect<DirectKeeper, never, Scope.Scope> =>
  Effect.gen(function* () {
    const run = yield* FiberSet.makeRuntime<never>();
    const clock = yield* Clock.Clock;

    const states = new Map<string, PeerState>();
    let stopped = false;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stopped = true;
        states.clear();
      }),
    );

    const noteCore = (state: PeerState, verdict: OutdatedSide | null) => {
      if (state.coreOutdated === verdict) return;
      state.coreOutdated = verdict;
      deps.onCoreOutdatedChange();
    };

    // Returns session uptime in ms (0 on dial failure) so flapping sessions
    // keep climbing the backoff ladder.
    const attempt = (deviceId: string, state: PeerState) =>
      Effect.gen(function* () {
        // Armed before the dial, so a drop reported before it returns still
        // ends the session's wait.
        const dropped = yield* Deferred.make<void>();
        state.dropped = dropped;
        const dialed = yield* Effect.result(deps.dial(deviceId));
        if (Result.isFailure(dialed)) {
          const error = dialed.failure;
          const message = errorMessageOf(error);
          state.failures += 1;
          // Log only when the failure reason changes since retries run
          // indefinitely.
          if (message !== state.lastFailure) {
            log.warn(
              `[peers] dial to ${deviceId} failed (attempt ${state.failures}): ${message}`,
            );
          }
          state.lastFailure = message;
          // Keep prior coreOutdated verdict across unrelated dial failures
          // until a session succeeds.
          const verdict = coreVerdictOf(error);
          if (verdict !== null) noteCore(state, verdict);
          return 0;
        }
        const upSince = elapsedMillisUnsafe(clock);
        if (state.failures > 0) {
          log.info(
            `[peers] session to ${deviceId} established after ${state.failures} failed attempts`,
          );
        }
        state.lastFailure = null;
        noteCore(state, null);
        state.failures = 0;
        yield* Deferred.await(dropped);
        return elapsedMillisUnsafe(clock) - upSince;
      });

    const keep = (deviceId: string) => {
      const state: PeerState = {
        loop: null,
        dropped: null,
        lastFailure: null,
        coreOutdated: null,
        failures: 0,
        wake: makeWake(),
      };
      state.loop = run(
        attempt(deviceId, state).pipe(
          Effect.repeat(
            restartSchedule(BACKOFF_LADDER_MS).pipe(wakeable(state.wake)),
          ),
          Effect.andThen(Effect.never),
        ),
      );
      return state;
    };

    const forget = (state: PeerState) => {
      if (state.loop !== null) run(Fiber.interrupt(state.loop));
    };

    return {
      reconcile(online) {
        // Ignore late roster updates during scope teardown.
        if (stopped) return;
        const live = new Set(online);
        for (const [deviceId, state] of states) {
          if (!live.has(deviceId)) {
            forget(state);
            states.delete(deviceId);
          }
        }
        for (const deviceId of live) {
          if (states.has(deviceId)) continue;
          states.set(deviceId, keep(deviceId));
        }
      },

      peerDropped(deviceId) {
        const state = states.get(deviceId);
        if (state?.dropped == null) return;
        const { dropped } = state;
        state.dropped = null;
        run(Deferred.succeed(dropped, undefined));
      },

      unavailableReason(deviceId) {
        return states.get(deviceId)?.lastFailure ?? null;
      },

      coreOutdated() {
        const verdicts: Record<string, OutdatedSide> = {};
        for (const [deviceId, state] of states) {
          if (state.coreOutdated !== null) {
            verdicts[deviceId] = state.coreOutdated;
          }
        }
        return verdicts;
      },

      dialNow() {
        for (const state of states.values()) state.wake.now();
      },
    } satisfies DirectKeeper;
  });
