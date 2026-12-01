// On Windows no ps tells a process's parent, birth or command line. A parent
// born after its child is already left out (nativefs/processes_windows.go).
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { exec } from "../processes.ts";

const Process = Schema.Struct({
  pid: Schema.Int,
  parent: Schema.Int,
  birth: Schema.Int,
  name: Schema.String,
  // The pid of its console's host.
  console: Schema.optionalKey(Schema.Int),
  command: Schema.optionalKey(Schema.String),
});

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Process));

export const readProcesses = (
  helper: string,
  {
    pids = [],
    timeout,
  }: {
    readonly pids?: ReadonlyArray<number>;
    readonly timeout?: Duration.Input;
  } = {},
) =>
  exec(helper, ["processes", ...pids.map(String)], { timeout }).pipe(
    Effect.map(({ stdout }) => {
      const table = new Map<number, typeof Process.Type>();
      for (const line of stdout.split("\n")) {
        const row = decodeLine(line);
        if (Option.isSome(row)) table.set(row.value.pid, row.value);
      }
      return table;
    }),
  );

// Exact: both sides come from the one stamp Windows keeps, and it hands a
// freed pid out again within moments.
const sameBirth = (recorded: number, live: number) => recorded === live;

const cwdOf = () => Effect.succeedNone;

export const makeNativefs = (helper: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const withSpawner = Effect.provideService(
      ChildProcessSpawner.ChildProcessSpawner,
      spawner,
    );

    const startedAt = Effect.fn("ProcessTable.startedAt")(function* (
      pid: number,
    ) {
      const table = yield* readProcesses(helper, {
        timeout: "5 seconds",
      }).pipe(Effect.option);
      return Option.flatMap(table, (processes) =>
        Option.fromNullishOr(processes.get(pid)?.birth),
      );
    }, withSpawner);

    // A command line that can't be read matches no recorded one.
    const listed = Effect.fn("ProcessTable.listed")(function* (
      pids: ReadonlyArray<number>,
    ) {
      const table = yield* readProcesses(helper, {
        pids,
        timeout: "15 seconds",
      }).pipe(
        Effect.orElseSucceed(() => new Map<number, typeof Process.Type>()),
      );
      const found = new Map<number, { startedAt: number; command: string }>();
      for (const pid of pids) {
        const row = table.get(pid);
        if (row !== undefined) {
          found.set(pid, { startedAt: row.birth, command: row.command ?? "" });
        }
      }
      return found;
    }, withSpawner);

    const identify = Effect.fn("ProcessTable.identify")(function* (
      pid: number,
    ) {
      const table = yield* readProcesses(helper).pipe(Effect.option);
      return Option.flatMap(table, (processes) =>
        Option.fromNullishOr(processes.get(pid)),
      );
    }, withSpawner);

    const running = Effect.fn("ProcessTable.running")(function* (name: string) {
      const table = yield* readProcesses(helper).pipe(
        Effect.orElseSucceed(() => new Map<number, typeof Process.Type>()),
      );
      return [...table.values()].some((row) => row.name === name);
    }, withSpawner);

    // Windows has no foreground, so a shell is held while its child or
    // another process on its console runs (what Git Bash forks and execs
    // outlives its parent). Untraced, as the terminals ask every two seconds.
    const held = Effect.fnUntraced(function* (pids: ReadonlyArray<number>) {
      if (pids.length === 0) return new Set<number>();
      const shells = new Set(pids);
      const table = yield* readProcesses(helper);
      const onConsole = new Map<number, number>();
      for (const pid of shells) {
        const host = table.get(pid)?.console;
        if (host !== undefined) onConsole.set(host, pid);
      }
      const busy = new Set<number>();
      for (const row of table.values()) {
        if (shells.has(row.parent)) busy.add(row.parent);
        const shell =
          row.console === undefined ? undefined : onConsole.get(row.console);
        if (shell !== undefined && shell !== row.pid) busy.add(shell);
      }
      return busy;
    }, withSpawner);

    return { startedAt, sameBirth, listed, identify, running, held, cwdOf };
  });
