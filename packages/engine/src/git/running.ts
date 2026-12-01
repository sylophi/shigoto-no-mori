import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { canonicalPath } from "../canonicalPath.ts";
import { findExecutable } from "../executables.ts";
import { keptAnswers } from "../keptAnswers.ts";
import { subcommandOf } from "../gitParse.ts";
import {
  DEFAULT_MAX_OUTPUT,
  GitCommandError,
  GitOutputTooLargeError,
  pathspecChunks,
  type RunOptions,
  SLOTTED_SUBCOMMANDS,
  SPAWN_SLOTS,
  encoder,
  decoder,
  identity,
  stderrOf,
} from "./documents.ts";
import {
  captureToFiles,
  exec,
  readAll,
  readAllBytes,
  readToExit,
} from "../processes.ts";
import { current } from "../platform.ts";
import * as Shells from "../Shells.ts";

const NETWORK_SUBCOMMANDS = new Set([
  "fetch",
  "pull",
  "push",
  "ls-remote",
  "clone",
]);
// Hook-running commands capture output to files so backgrounded hook children
// cannot hold pipes open.
const RUNS_HOOKS = new Set([
  "am",
  "checkout",
  "cherry-pick",
  "clone",
  "commit",
  "merge",
  "pull",
  "push",
  "rebase",
  "revert",
  "switch",
  "worktree add",
]);
// Deadlines for network commands that can hang over SSH. Pull and clone are
// excluded (pull can leave a half-updated tree, clones can be large).
const NETWORK_DEADLINES = new Map<string, Duration.Input>([
  ["fetch", "5 minutes"],
  ["push", "10 minutes"],
]);
// Stall detection for HTTP transfers. Leave SSH keepalive to user config.
const STALL_LIMIT = [
  "-c",
  "http.lowSpeedLimit=1000",
  "-c",
  "http.lowSpeedTime=60",
];

// Single-step index writes safe to retry when another git process briefly holds
// index.lock.
const WAITS_FOR_INDEX = new Set([
  "add",
  "apply",
  "checkout",
  "commit",
  "mv",
  "read-tree",
  "reset",
  "restore",
  "rm",
  "switch",
  "update-index",
]);

// Prevent git status from taking index.lock to refresh its stat cache and
// racing with user writes.
const OPTIONAL_LOCKS_OFF = { GIT_OPTIONAL_LOCKS: "0" };

export const indexHeld = (error: unknown): boolean => {
  if (!(error instanceof GitCommandError) || error.exitCode === null) {
    return false;
  }
  const first = stderrOf(error).split("\n", 1)[0] ?? "";
  return (
    /^(fatal|error): Unable to create '/.test(first) &&
    first.endsWith("index.lock': File exists.")
  );
};
export const waitingForIndex = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.retry(effect, {
    schedule: Schedule.exponential("50 millis"),
    times: 5,
    while: indexHeld,
  });

// Read live env rather than cached engine config because tests override PATH at
// runtime.
const lookupVariables = (env: Readonly<Record<string, string>>) =>
  Effect.suspend(() => {
    const now = ConfigProvider.fromEnv({ preserveEmptyStrings: true });
    const variable = (name: string) =>
      name in env
        ? Effect.succeed<string | undefined>(env[name])
        : Config.String(name).pipe(
            Effect.orElseSucceed(() => undefined),
            Effect.provideService(ConfigProvider.ConfigProvider, now),
          );
    return Effect.all([variable("PATH"), variable("DEVELOPER_DIR")]);
  });

export const makeRunning = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const shells = yield* Shells.Shells;
  const slots = yield* Semaphore.make(SPAWN_SLOTS);

  // Bypass macOS /usr/bin/git xcrun shim for read commands to save 6-9ms per
  // spawn. Hooked commands still use the shim for SDK env vars.
  const gits = yield* keptAnswers(
    ([searched, developerDir]: readonly [string, string | undefined]) =>
      Effect.gen(function* () {
        const first = yield* findExecutable("git").pipe(
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromEnv({ env: { PATH: searched } }),
          ),
        );
        if (Option.getOrUndefined(first) !== "/usr/bin/git") return "git";
        const { stdout } = yield* exec("/usr/bin/xcrun", ["--find", "git"], {
          env: { DEVELOPER_DIR: developerDir },
          extendEnv: true,
        });
        const found = stdout.trim();
        return found.startsWith("/") ? found : "git";
      }).pipe(
        Effect.orElseSucceed(() => "git"),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ),
    "1 minute",
  );
  const readGit = Effect.fnUntraced(function* (
    env: Readonly<Record<string, string>>,
  ) {
    if (current() !== "darwin") return "git";
    const [searched, developerDir] = yield* lookupVariables(env);
    // Stop before the first relative or empty PATH entry since spawn resolves
    // those against cwd.
    const ahead = Arr.takeWhile((searched ?? "").split(":"), (dir) =>
      dir.startsWith("/"),
    );
    if (ahead.length === 0) return "git";
    return yield* gits.get([ahead.join(":"), developerDir]);
  });

  const runner = <A>(
    span: string,
    read: (
      stdout: Stream.Stream<Uint8Array, GitCommandError>,
      limit: number,
      tooLarge: () => GitOutputTooLargeError,
    ) => Effect.Effect<A, GitCommandError | GitOutputTooLargeError>,
  ) =>
    Effect.fn(span)(function* (
      cwd: string,
      args: readonly string[],
      options: RunOptions = {},
    ) {
      const subcommand = subcommandOf(args);
      const slotKey =
        subcommand === "worktree"
          ? `worktree ${args[args.indexOf(subcommand) + 1] ?? ""}`
          : subcommand;
      yield* Effect.annotateCurrentSpan({ subcommand, cwd });
      const failed = (exitCode: number | null) => (cause: unknown) =>
        new GitCommandError({ subcommand, exitCode, cause });
      const limit = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
      const deadline = options.deadline ?? NETWORK_DEADLINES.get(subcommand);
      const tooLarge = () =>
        new GitOutputTooLargeError({ subcommand, limitBytes: limit });
      const once = Effect.scoped(
        Effect.gen(function* () {
          const gitArgs = NETWORK_SUBCOMMANDS.has(subcommand)
            ? [...STALL_LIMIT, ...args]
            : [...args];
          // Pin git messages to English for stderr matching.
          const env = {
            ...options.env,
            LC_ALL: "C",
            ...(subcommand === "status" ? OPTIONAL_LOCKS_OFF : {}),
          };
          const stdin =
            options.stdin === undefined
              ? undefined
              : Stream.make(encoder.encode(options.stdin));
          // Runs in its own process group so scope close kills git, hooks, and
          // ssh without prompting on a tty.
          const ran = RUNS_HOOKS.has(slotKey)
            ? captureToFiles(spawner, "git", gitArgs, {
                cwd,
                env,
                stdin,
                onStderr: options.onStderr,
              }).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
                Effect.provideService(Shells.Shells, shells),
                Effect.flatMap(({ stdout, stderr, code }) =>
                  Effect.map(
                    read(Stream.make(stdout), limit, tooLarge),
                    (out) => ({
                      read: [
                        out,
                        decoder.decode(stderr.subarray(0, DEFAULT_MAX_OUTPUT)),
                      ] as const,
                      code,
                    }),
                  ),
                ),
              )
            : Effect.gen(function* () {
                const handle = yield* spawner.spawn(
                  ChildProcess.make(yield* readGit(env), gitArgs, {
                    cwd,
                    env,
                    extendEnv: true,
                    stdin: stdin ?? "ignore",
                  }),
                );
                const stderr = handle.stderr.pipe(
                  Stream.mapError(failed(null)),
                );
                // Kill process group on exit so child processes do not hold
                // pipes open.
                return yield* readToExit(
                  handle,
                  Effect.all(
                    [
                      read(
                        handle.stdout.pipe(Stream.mapError(failed(null))),
                        limit,
                        tooLarge,
                      ),
                      readAll(
                        options.onStderr === undefined
                          ? stderr
                          : stderr.pipe(Stream.tap(options.onStderr)),
                        DEFAULT_MAX_OUTPUT,
                        { decoder },
                      ),
                    ],
                    { concurrency: 2 },
                  ),
                );
              });
          const {
            read: [stdout, stderr],
            code,
          } = yield* ran.pipe(
            Effect.catchTag(["PlatformError", "NoScriptShell"], (cause) =>
              Effect.fail(failed(null)(cause)),
            ),
          );
          if (
            code !== 0 &&
            options.anyExit !== true &&
            !(options.okExitCodes ?? []).includes(code)
          ) {
            return yield* failed(code)(
              new Error(
                stderr.trim() || `git ${subcommand} exited with ${code}`,
              ),
            );
          }
          return stdout;
        }),
      ).pipe(
        deadline === undefined
          ? identity
          : Effect.timeoutOrElse({
              duration: deadline,
              orElse: () =>
                Effect.fail(
                  failed(null)(
                    new Error(
                      `git ${subcommand} didn't finish within ${Duration.toSeconds(Duration.fromInputUnsafe(deadline))} s.`,
                    ),
                  ),
                ),
            }),
        SLOTTED_SUBCOMMANDS.has(slotKey) ? slots.withPermit : identity,
      );
      return yield* WAITS_FOR_INDEX.has(subcommand) && options.once !== true
        ? waitingForIndex(once)
        : once;
    });

  const run = runner("Git.run", (stdout, limit, tooLarge) =>
    readAll(stdout, limit, { tooLarge, decoder }),
  );
  const runBytes = runner("Git.runBytes", readAllBytes);

  const runLenient = (
    cwd: string,
    args: readonly string[],
    options: RunOptions = {},
  ) =>
    run(cwd, args, { ...options, anyExit: true }).pipe(
      Effect.catchTags({ GitCommandError: () => Effect.succeed("") }),
    );

  // Refresh stat cache before commands that rely on it, since
  // GIT_OPTIONAL_LOCKS=0 skips refreshing.
  const refreshIndex = (worktree: string) =>
    runLenient(worktree, ["update-index", "-q", "--refresh"]);

  const succeeds = (cwd: string, args: readonly string[]) =>
    run(cwd, args).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );

  // --literal-pathspecs prevents git from treating filenames like a[1].txt as
  // globs.
  const runChunked = (
    worktree: string,
    args: readonly string[],
    paths: readonly string[],
    options?: RunOptions,
  ) =>
    Effect.forEach(pathspecChunks(paths), (chunk) =>
      run(worktree, ["--literal-pathspecs", ...args, "--", ...chunk], options),
    );

  // Serialize index writes per worktree to avoid self-inflicted index.lock
  // failures.
  const indexLocks = new Map<string, Semaphore.Semaphore>();
  const withIndexLock = <A, E, R>(
    worktree: string,
    task: Effect.Effect<A, E, R>,
  ) =>
    Effect.suspend(() => {
      let lock = indexLocks.get(worktree);
      if (!lock) {
        lock = Semaphore.makeUnsafe(1);
        indexLocks.set(worktree, lock);
      }
      return lock.withPermit(task);
    });

  const gitPath = (cwd: string, name: string) =>
    Effect.map(
      run(cwd, ["rev-parse", "--path-format=absolute", "--git-path", name]),
      (out) => canonicalPath(out.trim()),
    );

  return {
    run,
    runBytes,
    runLenient,
    refreshIndex,
    succeeds,
    runChunked,
    withIndexLock,
    gitPath,
  };
});

export type RunningArea = Effect.Success<typeof makeRunning>;
