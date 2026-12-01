import { cliContract } from "@shigomori/contracts/modules/cli";
import type { EffectHandlers } from "@shigomori/contracts/types";
import { requireCliBinary } from "@host/lib/cli/binary";
import {
  cliStatus,
  installCli,
  uninstallCliEverything,
} from "@host/lib/cli/install";
import {
  HookShell,
  installShellIntegration,
  shellIntegrationStatus,
  uninstallShellIntegration,
} from "@host/lib/cli/shell";
import * as Engine from "@host/lib/Engine";
import * as Scripts from "@host/lib/Scripts";
import * as HostFacts from "@host/lib/HostFacts";
import type { HostServices } from "@host/process/services";
import * as Doctor from "@shigomori/engine/Doctor";
import * as Effect from "effect/Effect";

// Caps hung git/gh probes. Fix mode runs the checklist twice so it gets 2x.
const DOCTOR_TIMEOUT_MS = 60_000;

// Passes only zdotdir (not XDG_CONFIG_HOME) so doctor inspects this app's data
// dir.
const runDoctor = (fix: boolean) =>
  Effect.gen(function* () {
    const { zdotdir } = yield* (yield* HookShell).read;
    const version = (yield* HostFacts.HostFacts).appVersion;
    const executable = yield* requireCliBinary;
    return yield* (yield* Doctor.Doctor)
      .run({
        version,
        executable,
        zdotdir,
        terminal: false,
        ...(fix
          ? {
              fix: {
                approve: () => Effect.succeed(true),
                failed: () => Effect.void,
              },
            }
          : {}),
      })
      .pipe(Effect.timeout(fix ? 2 * DOCTOR_TIMEOUT_MS : DOCTOR_TIMEOUT_MS));
  });

export const cliHandlers = {
  status: () => cliStatus,
  install: ({ force }) => installCli(force),
  uninstall: () => Effect.andThen(uninstallCliEverything, cliStatus),
  shellStatus: () => shellIntegrationStatus,
  shellInstall: () => installShellIntegration,
  shellUninstall: () => uninstallShellIntegration,
  doctor: () => runDoctor(false),
  // Always reap removed projects even if a partial fix fails.
  doctorFix: () =>
    Engine.changing(runDoctor(true), {}).pipe(
      Effect.ensuring(
        Effect.flatMap(
          Scripts.Scripts,
          (scripts) => scripts.reapRemovedProjects,
        ),
      ),
    ),
} satisfies EffectHandlers<typeof cliContract, unknown, HostServices>;
