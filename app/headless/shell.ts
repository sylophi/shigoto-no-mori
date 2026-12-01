import { callFailureOf } from "@shigomori/contracts/errors";
import type { UpdaterState } from "@shigomori/contracts/schemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as Shell from "@host/lib/Shell";
import { quit } from "@host/process/run";
import type { HostFacts } from "@shared/hostFacts";
import type { HeadlessAccount } from "./account";
import { makeHeadlessUpdater } from "./updater";

const refused = (words: string) => Effect.fail(callFailureOf(new Error(words)));

const call = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: callFailureOf });

export const layer = (
  facts: HostFacts,
  account: Pick<HeadlessAccount, "setAcceptsCommands">,
) =>
  Layer.unwrap(
    Effect.map(PubSub.unbounded<UpdaterState>(), (states) => {
      const updater = makeHeadlessUpdater(facts, (state) =>
        PubSub.publishUnsafe(states, state),
      );
      const relaunch = Effect.sync(() => quit(true));
      return Layer.succeed(
        Shell.Shell,
        Shell.Shell.of({
          relaunch,
          // Data folder was released, so restart to recover.
          moveFailed: (reason) =>
            Effect.logError(`The data folder move failed: ${reason}`).pipe(
              Effect.andThen(relaunch),
            ),
          updater: {
            check: call(updater.calls.check),
            install: (unattended) =>
              call(() => updater.calls.install(unattended)),
            update: (unattended) =>
              call(() => updater.calls.update(unattended)),
            state: Effect.sync(updater.currentUpdaterState),
            noteState: () => Effect.void,
            states: PubSub.subscribe(states).pipe(
              Effect.map(Stream.fromSubscription),
            ),
          },
          holdUpdater: (forWhat) =>
            Effect.promise(() => updater.calls.hold({ for: forWhat })),
          resumeUpdater: Effect.promise(updater.calls.resume),
          stopUpdaterBridge: Effect.promise(updater.releaseBridge),
          migration: () => Effect.void,
          guide: () => refused("This machine has no window to guide."),
          account: () => Effect.void,
          // Headless servers have no keychain, so store keys stay unencrypted
          // on disk.
          deviceStoreKey: Effect.succeed(null),
          setAcceptsCommands: (enabled) =>
            call(async () => account.setAcceptsCommands(enabled)),
          keepReachable: Effect.succeed(null),
          setKeepReachable: () =>
            refused(
              "On Linux the service keeps the host running (`sm service status`).",
            ),
        }),
      ).pipe(Layer.merge(updater.layer));
    }),
  );
