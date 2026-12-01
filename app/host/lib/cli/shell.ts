// On the engine's ShellIntegration so the app and a terminal never disagree
// about the hook.
import type { ShellIntegrationStatus } from "@shigomori/contracts/modules/cli";
import { outputUntil } from "@shared/shellEnv";
import * as ShellIntegration from "@shigomori/engine/ShellIntegration";
import * as Shells from "@shigomori/engine/Shells";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { keptAnswers } from "@shigomori/engine/keptAnswers";

// A Finder-launched app has no ZDOTDIR or XDG_CONFIG_HOME, so the hook could
// land in a file the shell never reads. Read from the interactive shell
// instead. The startup env rebuild sees exports only, and a ZDOTDIR a .zshenv
// sets without exporting still names the rc file.
const SENTINEL = "__SHIGOMORI_HOOK_ENV__";
const END = "__SHIGOMORI_HOOK_ENV_END__";
const PROBE_TIMEOUT_MS = 5000;

// Empty values still count: they neutralize a stale variable in the app's own
// environment.
const hookPlaceOf = (output: string) => {
  const end = output.lastIndexOf(END);
  const at = end < 0 ? -1 : output.lastIndexOf(SENTINEL, end);
  if (at < 0) return Option.none();
  const [zdotdir = "", configHome = ""] = output
    .slice(at + SENTINEL.length, end)
    .split("\x1f");
  return Option.some({ zdotdir, configHome });
};

// A probe that answered is kept an hour (a profile edit moves it). Until one
// answers, config is looked for where it goes by default.
export class HookShell extends Context.Service<
  HookShell,
  { readonly read: Effect.Effect<ShellIntegration.HookShell> }
>()("sm/host/HookShell") {}

export const layer = Layer.effect(
  HookShell,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const shells = yield* Shells.Shells;
    // Read up to END, then the shell's exit, which a job its startup files left
    // holding stdout doesn't hold.
    const probes = yield* keptAnswers(
      (shell: string) =>
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(
              shell,
              [
                "-ilc",
                `printf '%s%s\x1f%s%s' '${SENTINEL}' "$ZDOTDIR" "$XDG_CONFIG_HOME" '${END}'`,
              ],
              { stdin: "ignore", stderr: "ignore" },
            ),
          );
          const output = yield* outputUntil(handle, END);
          const code = yield* handle.exitCode;
          return yield* Effect.fromOption(
            code === 0 ? Option.flatMap(output, hookPlaceOf) : Option.none(),
          );
        }).pipe(Effect.scoped, Effect.timeout(PROBE_TIMEOUT_MS)),
      Duration.hours(1),
    );
    return HookShell.of({
      read: Effect.gen(function* () {
        const { program, login } = yield* shells.interactive;
        if (!login) return { zdotdir: "", interactiveShell: program };
        const place = yield* probes.get(program).pipe(Effect.option);
        return Option.match(place, {
          onNone: () => ({ zdotdir: "", interactiveShell: program }),
          onSome: (found) => ({ ...found, interactiveShell: program }),
        });
      }),
    });
  }),
);

const onShell = <A, E>(
  f: (
    integration: ShellIntegration.ShellIntegration["Service"],
    shell: ShellIntegration.HookShell,
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const shell = yield* (yield* HookShell).read;
    return yield* f(yield* ShellIntegration.ShellIntegration, shell);
  });

class ShellHookError extends Schema.TaggedError<ShellHookError>()(
  "ShellHookError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export const shellIntegrationStatus = onShell((integration, shell) =>
  Effect.map(
    integration.status(shell),
    ({ document }): ShellIntegrationStatus => ({
      interactiveShell:
        document.interactiveShell === "" ? null : document.interactiveShell,
      shells: document.shells,
    }),
  ),
);

export const installShellIntegration = Effect.gen(function* () {
  const kind = yield* onShell((integration, shell) =>
    integration.shellKind(shell),
  );
  if (kind === "") {
    return yield* new ShellHookError({
      reason: "Couldn't determine your interactive shell.",
    });
  }
  yield* onShell((integration, shell) => integration.install(kind, shell));
  return yield* shellIntegrationStatus;
});

// A partial removal (an edited block) is not a failure: the status shows it as
// modified. A hook that stays installed is.
export const uninstallShellIntegration = Effect.gen(function* () {
  const results = yield* onShell((integration, shell) =>
    integration.uninstall(shell),
  );
  const status = yield* shellIntegrationStatus;
  const failure = results.find(Result.isFailure);
  if (
    failure !== undefined &&
    status.shells.some((hook) => hook.state === "installed")
  ) {
    return yield* new ShellHookError({ reason: failure.failure.message });
  }
  return status;
});
