import type * as Effect from "effect/Effect";
import type { Relaunched } from "../relaunchEnv.ts";
import type { ReleaseInfo } from "../updateFeed.ts";
import type {
  InstallError,
  NotInBundle,
  Ran,
  StageError,
  UpdateInput,
} from "./documents.ts";

export type Installation = {
  // A run outside an installed app refuses, so a stray copy never updates the
  // install.
  readonly installed: (
    executable: string,
  ) => Effect.Effect<string, NotInBundle>;
  readonly pruneLeftovers: (installed: string) => Effect.Effect<void>;
  // Checked against the installed app and what the feed offered.
  readonly unpack: (
    installed: string,
    release: ReleaseInfo,
    input: UpdateInput,
  ) => Effect.Effect<string, StageError>;
  readonly swap: (
    staged: string,
    installed: string,
    version: string,
    pid: number,
    carried: Relaunched | undefined,
  ) => Effect.Effect<void, InstallError>;
  // A relaunch after such a swap would start a second app.
  readonly startsAppOnSwap: boolean;
  readonly relaunch: (
    installed: string,
    carried: Relaunched,
  ) => Effect.Effect<Ran>;
};
