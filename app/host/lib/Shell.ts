import type { CallFailure } from "@shigomori/contracts/errors";
import type { DeviceAccount } from "@shigomori/contracts/modules/session";
import type { UpdaterState } from "@shigomori/contracts/schemas";
import type { MigrationProgress } from "@shigomori/contracts/schemas/migration";
import type {
  GuideDrivePayload,
  GuideReply,
} from "@shigomori/contracts/modules/guide";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

export class Shell extends Context.Service<
  Shell,
  {
    // Asked without waiting, since the shell stops this process to do it.
    readonly relaunch: Effect.Effect<void>;
    // Asked without waiting.
    readonly moveFailed: (reason: string) => Effect.Effect<void>;
    // unattended marks a call another device made: a busy host refuses it
    // instead of prompting a screen nobody watches.
    readonly updater: {
      readonly check: Effect.Effect<void, CallFailure>;
      readonly install: (
        unattended: boolean,
      ) => Effect.Effect<void, CallFailure>;
      readonly update: (
        unattended: boolean,
      ) => Effect.Effect<void, CallFailure>;
      readonly state: Effect.Effect<UpdaterState>;
      readonly noteState: (state: UpdaterState) => Effect.Effect<void>;
      readonly states: Effect.Effect<
        Stream.Stream<UpdaterState>,
        never,
        Scope.Scope
      >;
    };
    // Null: no check or install, one under way ended. Else the version an
    // install under way restarts into (empty when unknown).
    readonly holdUpdater: (
      forWhat: "move" | "reset",
    ) => Effect.Effect<string | null>;
    readonly resumeUpdater: Effect.Effect<void>;
    // Asked without waiting.
    readonly stopUpdaterBridge: Effect.Effect<void>;
    readonly migration: (
      progress: MigrationProgress,
    ) => Effect.Effect<void, CallFailure>;
    readonly guide: (
      payload: GuideDrivePayload,
    ) => Effect.Effect<GuideReply, CallFailure>;
    readonly account: (state: DeviceAccount) => Effect.Effect<void>;
    // Null where there is no keychain. A failure is a keychain that could not
    // be had, never a reason to store plain.
    readonly deviceStoreKey: Effect.Effect<string | null, CallFailure>;
    // Refused signed out.
    readonly setAcceptsCommands: (
      enabled: boolean,
    ) => Effect.Effect<void, CallFailure>;
    readonly keepReachable: Effect.Effect<boolean | null, CallFailure>;
    readonly setKeepReachable: (
      on: boolean,
    ) => Effect.Effect<void, CallFailure>;
  }
>()("sm/host/Shell") {}

export const installingWords = (version: string) =>
  version === ""
    ? "An update is installing, and the app restarts into it."
    : `The update to ${version} is installing, and the app restarts into it.`;
