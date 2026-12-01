import { spawn } from "node:child_process";
import { startable, startOnWindows } from "@shigomori/engine/batchFiles";
import { findOn } from "@shigomori/engine/executables";
import { byFamily } from "@shigomori/engine/platform";
import { errnoWords } from "@shigomori/engine/platformErrors";
import { KILL_GRACE } from "@shigomori/engine/processes";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ExitCode, Killed } from "./errors.ts";
import { releaseStdin } from "./stdinFd.ts";

class StartFailed extends Schema.TaggedError<StartFailed>()("StartFailed", {
  kind: Schema.Literals(["exec", "shell"]),
  program: Schema.String,
  reason: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return this.kind === "exec"
      ? `failed to exec ${this.program}: ${this.reason}`
      : `Couldn't start ${this.program}: ${this.reason}`;
  }
}

const PASSED = [
  "SIGINT",
  "SIGQUIT",
  "SIGTERM",
  "SIGHUP",
  "SIGUSR1",
  "SIGUSR2",
  "SIGTSTP",
  "SIGCONT",
] as const;

// On a TTY, the terminal or the shell already delivers these to the entire
// foreground process group. Re-sending would deliver them twice (for example,
// triggering a forced quit on dev servers).
const FROM_TERMINAL = new Set<NodeJS.Signals>([
  "SIGINT",
  "SIGQUIT",
  "SIGTSTP",
  "SIGHUP",
  "SIGCONT",
]);

// Windows delivers console signals to all attached processes, so hold them
// without relaying.
const CONSOLE: ReadonlyArray<NodeJS.Signals> = ["SIGINT", "SIGBREAK", "SIGHUP"];

export const handOver = (
  kind: StartFailed["kind"],
  program: string,
  args: ReadonlyArray<string>,
  options: Options,
) =>
  Effect.flatMap(startOf(program, args, options.env["PATH"] ?? ""), (start) =>
    handedOver(kind, program, start, options),
  );

type Options = {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
};

const startOf = (
  program: string,
  args: ReadonlyArray<string>,
  searched: string,
) =>
  byFamily({
    posix: Effect.succeed({ command: program, args, shell: false }),
    windows: startOnWindows((name) => findOn(searched, name), program, args),
  });

const handedOver = (
  kind: StartFailed["kind"],
  program: string,
  start: ReturnType<typeof startable>,
  options: Options,
) =>
  Effect.callback<
    { readonly code: number } | { readonly signal: NodeJS.Signals },
    StartFailed
  >((resume) => {
    const atTerminal =
      process.stdin.isTTY === true ||
      process.stdout.isTTY === true ||
      process.stderr.isTTY === true;
    const env = Object.fromEntries(
      Object.entries(options.env).filter(([, value]) => value !== undefined),
    );
    releaseStdin();
    const child = spawn(start.command, start.args, {
      cwd: options.cwd,
      env,
      stdio: "inherit",
      shell: start.shell,
    });
    const gone = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
    });
    const relay = (signal: NodeJS.Signals) => {
      if (!(atTerminal && FROM_TERMINAL.has(signal))) child.kill(signal);
      // Stop ourselves too so shell job control sees the suspend.
      if (signal === "SIGTSTP") process.kill(process.pid, "SIGSTOP");
    };
    const { held, pass } = byFamily({
      posix: { held: PASSED, pass: relay },
      windows: { held: CONSOLE, pass: () => {} },
    });
    const set = held.map((signal) => {
      const listeners = process.listeners(signal);
      const listener = () => pass(signal);
      process.removeAllListeners(signal);
      process.on(signal, listener);
      return { signal, listeners, listener };
    });
    let settled = false;
    const settle = () => {
      if (settled) return false;
      settled = true;
      for (const { signal, listeners, listener } of set) {
        process.removeListener(signal, listener);
        for (const kept of listeners) process.on(signal, kept);
      }
      return true;
    };
    child.once("error", (cause) => {
      if (!settle()) return;
      resume(
        Effect.fail(
          new StartFailed({
            kind,
            program,
            reason: errnoWords(cause, cause.message),
            cause,
          }),
        ),
      );
    });
    child.once("exit", (code, signal) => {
      if (!settle()) return;
      resume(
        Effect.succeed(signal === null ? { code: code ?? 1 } : { signal }),
      );
    });
    return Effect.gen(function* () {
      if (!settle()) return;
      child.kill("SIGTERM");
      const waited = yield* Effect.promise(() => gone).pipe(
        Effect.timeoutOption(KILL_GRACE),
      );
      if (Option.isSome(waited)) return;
      child.kill("SIGKILL");
      yield* Effect.promise(() => gone);
    });
  }).pipe(
    Effect.flatMap((ended): Effect.Effect<void, ExitCode | Killed> =>
      "signal" in ended
        ? new Killed({ signal: ended.signal })
        : ended.code === 0
          ? Effect.void
          : new ExitCode({ code: ended.code }),
    ),
  );
