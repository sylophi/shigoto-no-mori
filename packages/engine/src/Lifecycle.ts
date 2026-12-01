import { scriptEnvOf, UNATTENDED_ENV } from "@shigomori/contracts/scriptEnv";
import {
  lifecycleScriptName,
  type LifecycleSlot,
  type ScriptEvent,
} from "@shigomori/contracts/schemas/scripts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { fileUntilExit, safeKill } from "./processes.ts";
import * as Paths from "./Paths.ts";
import { byFamily } from "./platform.ts";
import { readDescendants } from "./processTable/ps.ts";
import * as Shells from "./Shells.ts";
import { scriptOutputDir, scriptOutputPath } from "./scriptOutput.ts";

export type Phase = "carryOver" | "setup" | "portPoolProvision" | "idle";

export type LifecycleEvent =
  | { readonly event: "phase"; readonly phase: Phase }
  | ({ readonly event: "script" } & ScriptEvent);

type Report = (event: LifecycleEvent) => Effect.Effect<void>;

// exitCode is null when the script never ran or died to a signal.
export type ScriptFailure = {
  readonly step: string;
  readonly exitCode: number | null;
};

export type ScriptContext = {
  readonly project: {
    readonly id: string;
    readonly name: string;
    readonly path: string;
  };
  readonly worktree: {
    readonly id: string;
    readonly name: string;
    readonly branch: string;
    readonly path: string;
    readonly isExternal: boolean;
  };
  // Empty for a bare repo.
  readonly projectBranch: string;
  readonly defaultBranch: string;
  readonly title: string;
  readonly description: string;
};

// `color` asks for truecolor output, for a run the app's console shows.
type RunInput = {
  readonly command: string;
  readonly slot: LifecycleSlot;
  readonly context: ScriptContext;
  readonly color: boolean;
  readonly report: Report;
};

export class Lifecycle extends Context.Service<
  Lifecycle,
  {
    readonly run: (input: RunInput) => Effect.Effect<{
      readonly code: number | null;
      readonly runId: string;
    }>;
  }
>()("sm/engine/Lifecycle") {}

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const secureRandom = yield* SecureRandom.SecureRandom;
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Paths.Paths;
  const shells = yield* Shells.Shells;

  // The spawner reaches only the shell's pid, as it leads no group, so what
  // the shell started is read before it dies and ended too. Windows's
  // taskkill ends the whole tree already.
  const endDescendants = (pid: number) =>
    byFamily({
      posix: readDescendants(pid).pipe(
        Effect.map((descendants) => {
          for (const descendant of descendants) {
            safeKill(descendant, "SIGTERM");
          }
        }),
        Effect.ignore,
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ),
      windows: Effect.void,
    });

  const run = Effect.fn("Lifecycle.run")(function* (input: RunInput) {
    const { context, slot, report } = input;
    const runId = yield* secureRandom.uuidV4();
    const script = (event: ScriptEvent) =>
      report({ event: "script", ...event } as LifecycleEvent);
    const started = (pid?: number) =>
      script({
        runId,
        kind: "started",
        projectId: context.project.id,
        worktreeId: context.worktree.id,
        slot,
        ...(pid === undefined ? {} : { pid, command: input.command }),
      });
    const exit = (code: number | null) =>
      script({ runId, kind: "exit", code }).pipe(Effect.as({ code, runId }));
    // Output goes to a file, not pipes: a child the script leaves in the
    // background keeps writing there and holds none of this process's pipes.
    const output = scriptOutputPath(
      paths.dataDir,
      context.worktree.id,
      lifecycleScriptName(slot),
    );
    const spawned = Effect.gen(function* () {
      const scriptShell = yield* shells.script;
      // The script shell takes its arguments as they are, so sh.env is left
      // out.
      const sh = yield* shells.containedSh('exec "$@" >>"$0" 2>&1', [
        output,
        ...scriptShell.runCommand(input.command),
      ]);
      yield* fs.makeDirectory(
        scriptOutputDir(paths.dataDir, context.worktree.id),
        { recursive: true },
      );
      // A new file, not the last one emptied: a child an earlier run
      // left writes on into its own.
      yield* fs.remove(output, { force: true });
      yield* fs.writeFileString(output, "");
      return yield* spawner.spawn(
        ChildProcess.make(sh.program, sh.args, {
          cwd: context.worktree.path,
          // Ctrl-C reaches the whole tree, and what the script leaves
          // running in the background (a dev database) outlives it.
          detached: false,
          extendEnv: true,
          env: {
            ...scriptShell.env,
            ...scriptEnvOf(context, lifecycleScriptName(slot)),
            ...UNATTENDED_ENV,
            COLUMNS: "120",
            ...(input.color ? { COLORTERM: "truecolor" } : {}),
          },
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
    }).pipe(Effect.result);
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawned;
        if (Result.isFailure(handle)) {
          yield* started();
          yield* script({
            runId,
            kind: "error",
            data: errorMessageOf(handle.failure),
          });
          return yield* exit(null);
        }
        // Added after the spawner's release, so the scope runs it first,
        // while the shell is still the parent of what it started.
        yield* Effect.addFinalizer((ended) =>
          Exit.hasInterrupts(ended)
            ? endDescendants(handle.success.pid)
            : Effect.void,
        );
        // Started before any output is read, so it comes first.
        yield* started(handle.success.pid);
        const decoder = new TextDecoder();
        // A signal death is no exit code, like a run that never started.
        const exitCode = handle.success.exitCode.pipe(
          Effect.map(Number),
          Effect.orElseSucceed(() => null),
        );
        const code = yield* fileUntilExit(output, exitCode, (chunk) =>
          script({
            runId,
            kind: "data",
            data: decoder.decode(chunk, { stream: true }),
          }),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.catch((error) =>
            script({ runId, kind: "error", data: errorMessageOf(error) }).pipe(
              Effect.andThen(exitCode),
            ),
          ),
        );
        const rest = decoder.decode();
        if (rest !== "") yield* script({ runId, kind: "data", data: rest });
        return yield* exit(code);
      }),
    );
  });

  return Lifecycle.of({ run });
});

export const layer = Layer.effect(Lifecycle, make);
