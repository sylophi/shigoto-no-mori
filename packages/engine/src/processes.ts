import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as CommandLine from "effect/process/CommandLine";
import * as Stream from "effect/Stream";
import { startOnWindows } from "./batchFiles.ts";
import { findOn } from "./executables.ts";
import { keptAnswers } from "./keptAnswers.ts";
import { byFamily } from "./platform.ts";
import { isMissingProgram } from "./platformErrors.ts";
import * as Shells from "./Shells.ts";
import { CD_FILE_ENV } from "./shellHook.ts";

// Without forceKillAfter, the platform spawner waits forever on a child that
// ignores SIGTERM.
export const KILL_GRACE = "3 seconds";

// Strip the shell hook directive env so child processes cannot chdir the user's
// shell.
export const childEnv = <V>(
  env: Readonly<Record<string, V | undefined>> | undefined,
) => ({ ...env, [CD_FILE_ENV]: undefined });

const withDefaults = (command: ChildProcess.Command): ChildProcess.Command =>
  ChildProcess.isStandardCommand(command)
    ? ChildProcess.make(command.command, command.args, {
        ...command.options,
        forceKillAfter: command.options.forceKillAfter ?? KILL_GRACE,
        env: childEnv(command.options.env),
        extendEnv:
          command.options.env === undefined || command.options.extendEnv,
      })
    : command;

const wordText = (word: CommandLine.Word) =>
  Redacted.isRedacted(word) ? Redacted.value(word) : word;

// Windows needs cmd for batch files and Node skips them when resolving bare
// names on PATH.
const windowsSpawner = Effect.fnUntraced(function* (
  inner: ChildProcessSpawner.ChildProcessSpawner["Service"],
) {
  const found = yield* keptAnswers(
    ([searched, name]: readonly [string, string]) => findOn(searched, name),
    "1 minute",
  );
  return (command: ChildProcess.Command) =>
    Effect.gen(function* () {
      if (!ChildProcess.isStandardCommand(command)) {
        return yield* inner.spawn(command);
      }
      const searched = wordText(
        command.options.env?.["PATH"] ?? process.env["PATH"] ?? "",
      );
      const started = yield* startOnWindows(
        (name) => found.get([searched, name]),
        command.command,
        command.args.map(wordText),
      );
      // Keep original args for non-batch commands so Redacted values stay
      // hidden on failure.
      return yield* inner.spawn(
        ChildProcess.make(
          started.command,
          started.shell ? started.args : command.args,
          {
            ...command.options,
            shell: started.shell,
          },
        ),
      );
    });
});

export const childDefaults = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.gen(function* () {
    const inner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const spawn = yield* byFamily({
      posix: Effect.succeed(inner.spawn),
      windows: windowsSpawner(inner),
    });
    return ChildProcessSpawner.make((command) => spawn(withDefaults(command)));
  }),
);

export const isPidAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Predicate.hasProperty(error, "code") && error.code === "EPERM";
  }
};

export const pidAlive = (pid: number) => Effect.sync(() => isPidAlive(pid));

export function safeKill(pid: number, signal: NodeJS.Signals): void {
  // Refuse pids -1, 0, and 1 to avoid signaling all user processes, our group,
  // or init.
  if (!Number.isInteger(pid) || Math.abs(pid) < 2) return;
  try {
    process.kill(pid, signal);
  } catch {}
}

const text = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

export const FILES_SCRIPT = 'err=$1; shift; "$@" >>"$0" 2>>"$err"; echo $?';

// Captures output to files instead of pipes so background children spawned by
// hooks do not block exit.
export const captureToFiles = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  command: string,
  args: ReadonlyArray<string>,
  options: {
    readonly all?: boolean;
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined> | undefined;
    readonly stdin?: Stream.Stream<Uint8Array>;
    readonly onStderr?:
      | ((chunk: Uint8Array) => Effect.Effect<void>)
      | undefined;
  } = {},
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const shells = yield* Shells.Shells;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "sm-run-" });
      const out = `${dir}/out`;
      const err = options.all === true ? out : `${dir}/err`;
      const { onStderr } = options;
      // Create the file before spawning so fileUntilExit can open it
      // immediately.
      if (onStderr !== undefined) yield* fs.writeFile(err, new Uint8Array());
      const sh = yield* shells.containedSh(FILES_SCRIPT, [
        out,
        err,
        command,
        ...args,
      ]);
      const handle = yield* spawner.spawn(
        ChildProcess.make(sh.program, sh.args, {
          stdin: options.stdin ?? "ignore",
          stderr: "ignore",
          ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
          env: { ...options.env, ...sh.env },
          extendEnv: true,
        }),
      );
      const exited = Effect.gen(function* () {
        const said = yield* text(handle.stdout);
        yield* handle.exitCode;
        return said;
      });
      const said = (
        onStderr === undefined
          ? yield* exited
          : yield* fileUntilExit(err, exited, onStderr)
      ).trim();
      const code = said === "" ? 1 : Number(said);
      const sizeOf = (file: string) =>
        Effect.map(fs.stat(file), ({ size }) => Number(size));
      const [outSize, errSize] = yield* Effect.all([sizeOf(out), sizeOf(err)]);
      // Unref after clean exit so scope cleanup does not kill background
      // children left by hooks.
      yield* Effect.asVoid(handle.unref);
      const stdout = (yield* fs.readFile(out)).subarray(0, outSize);
      const stderr =
        options.all === true
          ? new Uint8Array()
          : (yield* fs.readFile(err)).subarray(0, errSize);
      return { stdout, stderr, code };
    }),
  );

const TAIL_EVERY = "50 millis";
const TAIL_CHUNK = 64 * 1024;

export const fileUntilExit = <A, E, R>(
  path: string,
  exit: Effect.Effect<A, E, R>,
  onChunk: (chunk: Uint8Array) => Effect.Effect<void>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const file = yield* fs.open(path, { flag: "r" });
      let read = 0;
      // Keep read and onChunk uninterruptible so interrupting the tail cannot
      // drop a chunk.
      const step = (upTo: number) =>
        Effect.uninterruptible(
          Effect.flatMap(
            file.readAlloc(Math.min(TAIL_CHUNK, upTo - read)),
            (chunk) => {
              if (Option.isNone(chunk) || chunk.value.length === 0) {
                return Effect.succeed(false);
              }
              read += chunk.value.length;
              return Effect.as(onChunk(chunk.value), read < upTo);
            },
          ),
        );
      const readTo = (upTo: number) =>
        read < upTo
          ? step(upTo).pipe(Effect.repeat({ while: (more) => more }))
          : Effect.void;
      const tail = yield* readTo(Infinity).pipe(
        Effect.ignore,
        Effect.repeat(Schedule.spaced(TAIL_EVERY)),
        Effect.forkScoped,
      );
      const exited = yield* Effect.exit(exit);
      yield* Fiber.interrupt(tail);
      yield* readTo(Number((yield* file.stat).size));
      return yield* exited;
    }),
  );

// Kill the process group on exit so lingering background children cannot hold
// pipes open forever. Not on Windows, where a tree ends only while its leader
// runs.
export const readToExit = <A, E, R>(
  handle: ChildProcessSpawner.ChildProcessHandle,
  read: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const reading = yield* Effect.forkScoped(read);
    // Abort immediately if the reader fails (e.g. output cap) because the child
    // may block on a full pipe.
    const code = yield* Effect.raceFirst(
      handle.exitCode,
      Effect.andThen(Fiber.join(reading), Effect.never),
    );
    yield* handle.kill({ forceKillAfter: KILL_GRACE }).pipe(Effect.ignore);
    return { read: yield* Fiber.join(reading), code: Number(code) };
  });

export class CommandError extends Schema.TaggedError<CommandError>()(
  "CommandError",
  {
    command: Schema.String,
    reason: Schema.Literals(["not-found", "timed-out", "too-large", "failed"]),
    exitCode: Schema.NullOr(Schema.Int),
    seconds: Schema.optional(Schema.Finite),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-found":
        return `${this.command} is not installed.`;
      case "timed-out":
        return `${this.command} didn't finish within ${this.seconds} s.`;
      case "too-large":
        return `${this.command} printed more than the app reads.`;
      case "failed":
        return this.exitCode === null
          ? `${this.command} did not finish.`
          : `${this.command} exited with ${this.exitCode}.`;
    }
  }
}

export const isCommandError = Schema.is(CommandError);

class ExitedError extends Error {
  readonly stdout: string;
  constructor(stderr: string, stdout: string) {
    super(stderr);
    this.stdout = stdout;
  }
}

export const stderrOf = (error: CommandError): string =>
  error.exitCode !== null && error.cause instanceof Error
    ? error.cause.message
    : "";

export const stdoutOf = (error: CommandError): string =>
  error.exitCode !== null && error.cause instanceof ExitedError
    ? error.cause.stdout
    : "";

const utf8 = new TextDecoder();

const DEFAULT_MAX_OUTPUT = 1024 * 1024;

interface Read {
  readonly chunks: Uint8Array[];
  size: number;
}

export const readAll = <E, E2 = never>(
  stream: Stream.Stream<Uint8Array, E>,
  limit: number,
  {
    tooLarge,
    decoder = utf8,
  }: {
    readonly tooLarge?: () => E2;
    readonly decoder?: { readonly decode: (bytes: Uint8Array) => string };
  } = {},
): Effect.Effect<string, E | E2> =>
  readAllBytes(stream, limit, tooLarge).pipe(
    Effect.map((bytes) => decoder.decode(bytes)),
  );

export const readAllBytes = <E, E2 = never>(
  stream: Stream.Stream<Uint8Array, E>,
  limit: number,
  tooLarge?: () => E2,
): Effect.Effect<Uint8Array, E | E2> =>
  stream.pipe(
    Stream.runFoldEffect(
      (): Read => ({ chunks: [], size: 0 }),
      (read: Read, chunk: Uint8Array): Effect.Effect<Read, E2> => {
        if (read.size + chunk.length > limit) {
          if (tooLarge) return Effect.fail(tooLarge());
          chunk = chunk.subarray(0, Math.max(0, limit - read.size));
        }
        read.size += chunk.length;
        read.chunks.push(chunk);
        return Effect.succeed(read);
      },
    ),
    Effect.map(({ chunks, size }) => {
      const all = new Uint8Array(size);
      let at = 0;
      for (const chunk of chunks) {
        all.set(chunk, at);
        at += chunk.length;
      }
      return all;
    }),
  );

interface ExecOptions {
  readonly cwd?: string | undefined;
  readonly env?: Record<string, string | undefined> | undefined;
  readonly extendEnv?: boolean | undefined;
  readonly timeout?: Duration.Input | undefined;
  readonly maxOutputBytes?: number | undefined;
  readonly all?: boolean | undefined;
  readonly anyExit?: boolean | undefined;
}

export const exec = Effect.fn("exec")(function* (
  command: string,
  args: readonly string[],
  options: ExecOptions = {},
): Effect.fn.Return<
  { readonly stdout: string; readonly stderr: string; readonly code: number },
  CommandError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const name = command.slice(command.lastIndexOf("/") + 1);
  yield* Effect.annotateCurrentSpan({ command: name });
  const fail = (
    reason: CommandError["reason"],
    cause: unknown,
    exitCode: number | null = null,
  ) => new CommandError({ command: name, reason, exitCode, cause });
  const limit = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
  const timeout = Duration.fromInputUnsafe(
    options.timeout ?? Duration.infinity,
  );
  return yield* Effect.gen(function* () {
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, [...args], {
        cwd: options.cwd,
        env: options.env,
        extendEnv: options.extendEnv,
        stdin: "ignore",
      }),
    );
    const {
      read: [stdout, stderr],
      code,
    } = yield* readToExit(
      handle,
      options.all === true
        ? Effect.all([readAll(handle.all, limit), Effect.succeed("")])
        : Effect.all(
            [
              readAll(handle.stdout, limit, {
                tooLarge: () => fail("too-large", undefined),
              }),
              readAll(handle.stderr, limit),
            ],
            { concurrency: 2 },
          ),
    );
    if (code !== 0 && options.anyExit !== true) {
      return yield* fail(
        "failed",
        new ExitedError(stderr.trim(), stdout),
        code,
      );
    }
    return { stdout, stderr, code };
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) =>
      isCommandError(error)
        ? error
        : fail(isMissingProgram(error) ? "not-found" : "failed", error),
    ),
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () =>
        Effect.fail(
          new CommandError({
            command: name,
            reason: "timed-out",
            exitCode: null,
            seconds: Duration.toSeconds(timeout),
            cause: undefined,
          }),
        ),
    }),
  );
});

export type Working = {
  readonly pid: number;
  readonly command: string;
  readonly cwd: string;
};

class ProcessesUnlisted extends Schema.TaggedError<ProcessesUnlisted>()(
  "ProcessesUnlisted",
  { code: Schema.Int },
) {
  override get message(): string {
    return `couldn't tell what runs in it: lsof failed (exit code ${this.code})`;
  }
}

// Run from / so lsof does not report itself inside a queried folder.
export const working = exec("lsof", ["-n", "-w", "+c0", "-d", "cwd", "-Fpcn"], {
  cwd: "/",
  timeout: "10 seconds",
  anyExit: true,
}).pipe(
  Effect.flatMap(({ stdout, code }) => {
    // lsof exits 1 if any process is unreadable while still printing the rest.
    if (stdout === "") return Effect.fail(new ProcessesUnlisted({ code }));
    const found: Working[] = [];
    let pid = 0;
    let command = "";
    for (const line of stdout.split("\n")) {
      const value = line.slice(1);
      if (line.startsWith("p")) pid = Number(value);
      else if (line.startsWith("c")) command = value;
      else if (line.startsWith("n") && pid !== process.pid) {
        found.push({ pid, command, cwd: value });
      }
    }
    return Effect.succeed(found as ReadonlyArray<Working>);
  }),
);
