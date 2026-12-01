// A packaged app rebuilds its environment once at startup, so every launch
// looks like the user's terminal however it was started: the OS launcher's
// variables, then the login shell's exports, then the app's own overrides.
import * as NodeServices from "@shared/nodeServices";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { userInfo } from "node:os";
import { loginShellOf } from "@shigomori/contracts/loginShell";
import { byPlatform } from "@shigomori/engine/platform";
import { log } from "@shared/log";

type Env = Record<string, string>;

const LAUNCHER = byPlatform({
  // Its PATH is the one path_helper in /etc/zprofile builds on.
  darwin: {
    keys: [
      "HOME",
      "USER",
      "LOGNAME",
      "TMPDIR",
      "SSH_AUTH_SOCK",
      "XPC_FLAGS",
      "XPC_SERVICE_NAME",
      "COMMAND_MODE",
      "OSLogRateLimit",
      "__CFBundleIdentifier",
      "__CF_USER_TEXT_ENCODING",
    ],
    path: "/usr/bin:/bin:/usr/sbin:/sbin",
  },
  linux: {
    keys: [
      "HOME",
      "USER",
      "LOGNAME",
      "LANG",
      "XDG_RUNTIME_DIR",
      "XDG_CONFIG_HOME",
      "XDG_DATA_HOME",
      "XDG_STATE_HOME",
      "DBUS_SESSION_BUS_ADDRESS",
      "SSH_AUTH_SOCK",
    ],
    path: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  },
  // Explorer starts an app with the user's whole environment, and Windows
  // has no login shell to rebuild it from.
  win32: null,
});

// Never a shell profile's to set: a leftover export would send the app's
// children somewhere the app isn't.
const APP_CONTRACT_PREFIX = "SHIGOMORI_";

// Named one by one: other SHIGOMORI_* variables are a worktree's, and an
// agent working in one would stamp its worktree onto the app.
const LAUNCHER_KEYS = ["SHIGOMORI_DATA_DIR"] as const;

const SHELL_SESSION_KEYS = new Set(["_", "PWD", "OLDPWD", "SHLVL"]);

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

// .zlogout runs after the command in a login shell, so its output comes
// after END.
const START = "__SHIGOMORI_ENV__";
const END = "__SHIGOMORI_ENV_END__";

const MAX_OUTPUT = 4 * 1024 * 1024;

// A shell can take seconds while the machine is still logging in. Past
// it the app runs on the launcher's environment.
const CAPTURE_TIMEOUT_MS = 20_000;

// How long output may trail the shell's exit.
const EXIT_GRACE_MS = 250;

// $SHELL is whatever the launcher had.
const loginShell = (launchEnv: NodeJS.ProcessEnv) =>
  loginShellOf({
    environment: "launcher",
    shellVar: launchEnv["SHELL"] ?? "",
    account: Effect.try(() => userInfo().shell ?? "").pipe(
      Effect.orElseSucceed(() => ""),
    ),
  }).pipe(Effect.map((shell) => (shell === "" ? null : shell)));

// SHELL names the shell the capture ran, so a child asking for the login
// shell gets the one whose exports it sees.
function launchBaseEnv(
  launcher: { readonly keys: ReadonlyArray<string>; readonly path: string },
  launchEnv: NodeJS.ProcessEnv,
  shell: string | null,
): Env {
  const base: Env = {};
  for (const key of launcher.keys) {
    const value = launchEnv[key];
    if (value !== undefined) base[key] = value;
  }
  base["PATH"] = launcher.path;
  if (shell !== null) base["SHELL"] = shell;
  return base;
}

function parseShellEnv(stdout: string): Env | null {
  const start = stdout.indexOf(START);
  if (start < 0) return null;
  const end = stdout.indexOf(END, start + START.length);
  if (end < 0) return null;
  const env: Env = {};
  for (const entry of stdout.slice(start + START.length, end).split("\0")) {
    const eq = entry.indexOf("=");
    if (eq <= 0) continue;
    const key = entry.slice(0, eq);
    // bash exports functions as `BASH_FUNC_name%%=() {...}`.
    if (!ENV_NAME.test(key)) continue;
    env[key] = entry.slice(eq + 1);
  }
  return env;
}

// Settled the moment the marker arrives, not on exit or stdout closing:
// a startup file that leaves `nohup x &` behind keeps the pipe open.
export const outputUntil = (
  handle: ChildProcessSpawner.ChildProcessHandle,
  end: string,
) => {
  const read = handle.stdout.pipe(
    Stream.decodeText(),
    Stream.scan(
      () => "",
      (text, chunk) => text + chunk,
    ),
    Stream.takeUntil((text) => text.includes(end) || text.length > MAX_OUTPUT),
    Stream.runLast,
  );
  const exited = handle.exitCode.pipe(
    Effect.ignore,
    Effect.andThen(Effect.sleep(EXIT_GRACE_MS)),
    Effect.as(Option.none<string>()),
  );
  return Effect.raceFirst(read, exited).pipe(
    Effect.map(
      Option.filter((text) => text.includes(end) && text.length <= MAX_OUTPUT),
    ),
  );
};

// -i sources .zshrc / .bashrc, where most users put their exports.
// `command` skips an alias named env. SIGKILL as an interactive zsh
// ignores SIGTERM.
const captureShellEnv = (shell: string, base: Env) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(
        shell,
        [
          "-ilc",
          `printf '%s' '${START}'; command env -0; printf '%s' '${END}'`,
        ],
        {
          env: base,
          stdin: "ignore",
          stderr: "ignore",
          detached: false,
          killSignal: "SIGKILL",
        },
      ),
    );
    return yield* outputUntil(handle, END);
  }).pipe(
    Effect.scoped,
    Effect.timeoutOption(CAPTURE_TIMEOUT_MS),
    Effect.map((output) =>
      Option.match(Option.flatten(output), {
        onNone: () => null,
        onSome: parseShellEnv,
      }),
    ),
    Effect.orElseSucceed(() => null),
  );

// A failed capture leaves the base alone: nothing else of the launcher's
// environment gets through.
function mergeShellEnv(
  base: Env,
  captured: Env | null,
  launchEnv: NodeJS.ProcessEnv,
): Env {
  const env = { ...base };
  for (const [key, value] of Object.entries(captured ?? {})) {
    if (SHELL_SESSION_KEYS.has(key) || key.startsWith(APP_CONTRACT_PREFIX)) {
      continue;
    }
    env[key] = value;
  }
  for (const key of LAUNCHER_KEYS) {
    const value = launchEnv[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

// process.env writes through to the C environ, so Electron's own helper
// processes see the rebuilt one too.
function replaceProcessEnv(env: Env): void {
  for (const key of Object.keys(process.env)) {
    if (!Object.hasOwn(env, key)) delete process.env[key];
  }
  Object.assign(process.env, env);
}

// Runs before the layer graph, so it brings the platform's services itself.
export async function applyUserShellEnv(): Promise<void> {
  if (LAUNCHER === null) return;
  const launchEnv = { ...process.env };
  const shell = Effect.runSync(loginShell(launchEnv));
  const base = launchBaseEnv(LAUNCHER, launchEnv, shell);
  const captured =
    shell === null
      ? null
      : await Effect.runPromise(
          captureShellEnv(shell, base).pipe(Effect.provide(NodeServices.layer)),
        );
  replaceProcessEnv(mergeShellEnv(base, captured, launchEnv));
  if (captured === null) {
    log.warn(
      `[shell] no environment from ${shell ?? "an unknown login shell"}, running on the launcher's`,
    );
  } else {
    log.info(`[shell] rebuilt the environment from ${shell}`);
  }
}
