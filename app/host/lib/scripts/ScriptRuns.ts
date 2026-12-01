// A PTY, not pipes, so programs see a TTY with a real size, emit color and read
// forwarded keystrokes. This wraps node-pty in the shape of an effect/process
// child: scoped, released by the kill chain, its exit an effect.
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { type IPty, spawn as spawnPty } from "node-pty";
import { messageOf } from "@shigomori/engine/errorDocument";
import * as Shells from "@shigomori/engine/Shells";
import * as ProcessTrees from "./ProcessTrees";
import type { Stop } from "./processTrees/tree";

export class PtySpawnError extends Schema.TaggedError<PtySpawnError>()(
  "PtySpawnError",
  {
    shell: Schema.String,
    cwd: Schema.String,
    reason: Schema.Literals(["cwd-missing", "shell-missing", "failed"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "cwd-missing":
        return `Worktree directory is missing: ${this.cwd}`;
      case "shell-missing":
        return `Shell not found: ${this.shell}`;
      case "failed":
        return "The script's terminal could not be started.";
    }
  }
}

export type SpawnOptions = {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly cols: number;
  readonly rows: number;
} & (
  | { readonly shell: Shells.ShShell; readonly command: string }
  | { readonly shell: Shells.Shell; readonly command: null }
);

// wait false moves on: an update's installer is waiting on the app to exit. An
// interactive shell ignores a stop and ends on a hangup.
export interface Stopping {
  readonly graceMs: number;
  readonly wait: boolean;
  readonly how?: Stop["how"];
}

const DEFAULT_STOPPING: Stopping = { graceMs: 3_000, wait: true };

// A delete or a quit must not hang behind a tree stuck in the kernel's I/O.
export const UNKILLABLE_WAIT_MS = 5_000;

export interface PtyHandle {
  readonly pid: number;
  // On Windows ConPTY starts the child only once its output reader is up, so
  // this waits for its first output.
  readonly started: Effect.Effect<void>;
  readonly write: (data: string) => void;
  readonly resize: (cols: number, rows: number) => void;
  // So a program writing faster than its output is taken blocks, as in any
  // terminal.
  readonly pause: () => void;
  readonly resume: () => void;
  readonly onData: (listener: (data: string) => void) => void;
  // Skips the EAGAIN and EIO noise of a PTY closing.
  readonly onError: (listener: (error: Error) => void) => void;
  readonly onExit: (
    listener: (exit: { exitCode: number; signal?: number | undefined }) => void,
  ) => void;
  // Once it has drained its output.
  readonly exit: Effect.Effect<unknown>;
}

// The app may have been launched from a tmux pane or a shell exporting its own
// size. node-pty strips the same set only when handed process.env itself.
const STALE_TERMINAL_ENV = new Set([
  "COLUMNS",
  "LINES",
  "TERMCAP",
  "WINDOWID",
  "TMUX",
  "TMUX_PANE",
  "STY",
  "WINDOW",
]);

export const spawn = Effect.fn("Pty.spawn")(function* (
  opts: SpawnOptions,
  stopping: () => Stopping,
) {
  const { program, args } = opts.shell;
  // node-pty's helper exits 1 without a word if the chdir or exec fails.
  const fs = yield* FileSystem.FileSystem;
  const exists = (path: string) =>
    fs.exists(path).pipe(Effect.orElseSucceed(() => false));
  const missing = !(yield* exists(opts.cwd))
    ? "cwd-missing"
    : !(yield* exists(program))
      ? "shell-missing"
      : null;
  if (missing !== null) {
    return yield* new PtySpawnError({
      shell: program,
      cwd: opts.cwd,
      reason: missing,
      cause: undefined,
    });
  }
  // node-pty's env is a plain string map.
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries({
    ...opts.env,
    ...opts.shell.env,
  })) {
    if (value !== undefined && !STALE_TERMINAL_ENV.has(key)) {
      env[key] = value;
    }
  }
  const trees = yield* ProcessTrees.ProcessTrees;
  const exited = yield* Deferred.make<{
    exitCode: number;
    signal: number | undefined;
  }>();
  const exit = Deferred.await(exited);
  const started = yield* Deferred.make<void>();
  const child = yield* Effect.acquireRelease(
    Effect.try({
      try: (): IPty =>
        spawnPty(
          program,
          opts.command === null
            ? [...args]
            : [...opts.shell.runArgs(opts.command)],
          {
            name: "xterm-256color",
            cols: opts.cols,
            rows: opts.rows,
            cwd: opts.cwd,
            env,
          },
        ),
      catch: (cause) =>
        new PtySpawnError({
          shell: program,
          cwd: opts.cwd,
          reason: "failed",
          cause,
        }),
    }),
    (spawned) => {
      const tree = {
        get pid() {
          return spawned.pid;
        },
        ownGroup: true,
        terminal: {
          close: () => spawned.kill(),
          interrupt: () => spawned.write("\x03"),
        },
      };
      return Effect.gen(function* () {
        if (yield* Deferred.isDone(exited)) return yield* trees.release(tree);
        const { graceMs, wait, how = "stop" } = stopping();
        if (!wait) return yield* trees.stopNow(tree);
        yield* trees.stop(tree, {
          how,
          graceMs,
          endMs: UNKILLABLE_WAIT_MS,
          exited: exit,
          name: `"${opts.command ?? program}"`,
        });
      });
    },
  );
  // node-pty reports exit only after the stream drains (or a short grace when a
  // grandchild holds the PTY), so the last output never races the exit.
  child.onExit(({ exitCode, signal }) => {
    Deferred.doneUnsafe(exited, Exit.succeed({ exitCode, signal }));
    Deferred.doneUnsafe(started, Exit.void);
  });
  if (child.pid > 0) Deferred.doneUnsafe(started, Exit.void);
  else {
    const first = child.onData(() => {
      first.dispose();
      Deferred.doneUnsafe(started, Exit.void);
    });
  }
  // node-pty's type leaves the emitter out.
  const on = (child as IPty & { on: (...args: never[]) => void }).on.bind(
    child,
  ) as (
    event: "error",
    listener: (error: NodeJS.ErrnoException) => void,
  ) => void;
  return {
    get pid() {
      return child.pid;
    },
    started: Deferred.await(started),
    write: (data) => child.write(data),
    resize: (cols, rows) => child.resize(cols, rows),
    pause: () => child.pause(),
    resume: () => child.resume(),
    onData: (listener) => void child.onData(listener),
    // node-pty rethrows a PTY read error unless someone else listens, and an
    // uncaught throw takes the host down. Skip the EAGAIN/EIO noise node-pty
    // filters. node-pty closes the PTY first, so exit follows a real error.
    onError: (listener) =>
      on("error", (error) => {
        const code = error.code ?? "";
        if (code.includes("EAGAIN") || code.includes("EIO")) return;
        listener(new Error(messageOf(error)));
      }),
    onExit: (listener) => void child.onExit(listener),
    exit,
  } satisfies PtyHandle;
});

export class ScriptRuns extends Context.Service<
  ScriptRuns,
  {
    readonly open: (opts: SpawnOptions) => Effect.Effect<
      {
        readonly pty: PtyHandle;
        readonly close: (stopping: Stopping) => Effect.Effect<void>;
      },
      PtySpawnError
    >;
  }
>()("sm/host/ScriptRuns") {}

const make = Effect.gen(function* () {
  const trees = yield* ProcessTrees.ProcessTrees;
  const fs = yield* FileSystem.FileSystem;
  const scope = yield* Effect.scope;
  const open = Effect.fn("ScriptRuns.open")(function* (opts: SpawnOptions) {
    const run = yield* Scope.fork(scope);
    // The default when the layer closes the run.
    let stopping = DEFAULT_STOPPING;
    const handle = yield* spawn(opts, () => stopping).pipe(
      Scope.provide(run),
      Effect.provideService(ProcessTrees.ProcessTrees, trees),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.onError(() => Scope.close(run, Exit.void)),
    );
    // Taken when close is called, not when its effect runs: the layer's own
    // close may come first.
    const close = (given: Stopping) => {
      stopping = given;
      return Scope.close(run, Exit.void);
    };
    // The release finds the child exited and only lets go of its tree.
    yield* handle.exit.pipe(
      Effect.andThen(() => close({ graceMs: 0, wait: false })),
      Effect.forkIn(scope),
    );
    return { pty: handle, close };
  });
  return ScriptRuns.of({ open });
});

export const layer = Layer.effect(ScriptRuns, make);
