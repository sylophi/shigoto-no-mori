// A signal goes to the process (its group, when it leads one) and to
// descendants still reachable by ppid (one that called setsid() left the
// group).
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schedule from "effect/Schedule";
import { readDescendants } from "@shigomori/engine/processTable/ps";
import { pidAlive, safeKill } from "@shigomori/engine/processes";
import { exitedWithin, type Stop, type Tree } from "./tree";

const SIGNALS = { stop: "SIGTERM", hangup: "SIGHUP" } as const;
const GROUP_POLL_MS = 100;

export const makeSignals = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const descendantPids = (rootPid: number) =>
    readDescendants(rootPid).pipe(
      Effect.orElseSucceed((): number[] => []),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );

  const signalTree = (pid: number, signal: NodeJS.Signals) =>
    Effect.sync(() => safeKill(-pid, signal)).pipe(
      Effect.andThen(descendantPids(pid)),
      Effect.map((descendants) => {
        for (const d of descendants) safeKill(d, signal);
      }),
    );

  // A lifecycle script shares the host's group (a terminal's Ctrl-C must reach
  // the whole tree), so signalling the group would take the host down.
  const signalPidTree = (pid: number, signal: NodeJS.Signals) =>
    descendantPids(pid).pipe(
      Effect.map((descendants) => {
        safeKill(pid, signal);
        for (const d of descendants) safeKill(d, signal);
      }),
    );

  const send = (tree: Tree, signal: NodeJS.Signals) =>
    tree.ownGroup
      ? signalTree(tree.pid, signal)
      : signalPidTree(tree.pid, signal);

  return {
    stop: Effect.fn("ProcessTrees.stop")(function* (tree: Tree, stop: Stop) {
      // A stopped group is down once empty, not once its leader exits: a child
      // that ignores the stop would be adopted by launchd. A hangup leaves what
      // outlives it, as a closed terminal does.
      const down =
        tree.ownGroup && stop.how === "stop"
          ? stop.exited.pipe(
              Effect.andThen(
                pidAlive(-tree.pid).pipe(
                  Effect.repeat({
                    schedule: Schedule.spaced(Duration.millis(GROUP_POLL_MS)),
                    while: (alive) => alive,
                  }),
                ),
              ),
            )
          : stop.exited;
      yield* send(tree, SIGNALS[stop.how]);
      if (yield* exitedWithin(down, stop.graceMs)) return true;
      yield* send(tree, "SIGKILL");
      if (yield* exitedWithin(down, stop.endMs)) return true;
      yield* Effect.logWarning(
        `[scripts] ${stop.name} (pid ${tree.pid}) survived SIGKILL, giving up on it`,
      );
      return false;
    }),
    // SIGTERM to the group at once, not after ps answers: descendants that
    // escaped via setsid() get reparented anyway.
    stopNow: Effect.fn("ProcessTrees.stopNow")((tree: Tree) =>
      tree.ownGroup
        ? Effect.sync(() => safeKill(-tree.pid, "SIGTERM"))
        : signalPidTree(tree.pid, "SIGTERM"),
    ),
    // The session's end hung up on its group, and node-pty closes the PTY once
    // output drains.
    release: () => Effect.void,
  };
});
