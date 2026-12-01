import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { byFamily } from "./platform.ts";
import { type CommandError, pidAlive } from "./processes.ts";
import { makeNativefs } from "./processTable/nativefs.ts";
import { makePs } from "./processTable/ps.ts";

// stillRunning counts it as the same process, so nothing takes over the work
// of an owner it can't tell is gone.
export const UNKNOWN_BIRTH = 0;

export type LiveProcess = {
  readonly startedAt: number;
  readonly command: string;
  readonly leadsGroup?: boolean;
};

export class ProcessTable extends Context.Service<
  ProcessTable,
  {
    readonly startedAt: (pid: number) => Effect.Effect<Option.Option<number>>;
    // To the table's precision.
    readonly sameBirth: (recorded: number, live: number) => boolean;
    readonly stillRunning: (
      pid: number,
      startedAt: number,
    ) => Effect.Effect<boolean>;
    readonly listed: (
      pids: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyMap<number, LiveProcess>>;
    // The file name is cut to 15 characters on Linux, and has .exe on Windows.
    readonly identify: (pid: number) => Effect.Effect<
      Option.Option<{
        readonly parent: number;
        readonly name: string;
      }>
    >;
    readonly running: (name: string) => Effect.Effect<boolean>;
    readonly held: (
      pids: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlySet<number>, CommandError>;
    // None on Windows, which can't tell.
    readonly cwdOf: (pid: number) => Effect.Effect<Option.Option<string>>;
  }
>()("sm/engine/ProcessTable") {}

// `nativefs` is the helper that reads the table on Windows.
const make = (nativefs: string) =>
  Effect.gen(function* () {
    const table = yield* byFamily({
      posix: makePs,
      windows: makeNativefs(nativefs),
    });

    // A live pid born at another time is another process. One whose birth the
    // table can't read counts as the same while the pid lives.
    const stillRunning = Effect.fn("ProcessTable.stillRunning")(function* (
      pid: number,
      startedAt: number,
    ) {
      if (pid < 2 || !(yield* pidAlive(pid))) return false;
      if (startedAt === UNKNOWN_BIRTH) return true;
      const started = yield* table.startedAt(pid);
      return Option.isSome(started)
        ? table.sameBirth(startedAt, started.value)
        : yield* pidAlive(pid);
    });

    return ProcessTable.of({ ...table, stillRunning });
  });

export const layer = (nativefs: string) =>
  Layer.effect(ProcessTable, make(nativefs));
