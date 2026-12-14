import { scriptsContract } from "@shigomori/contracts/modules/scripts";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import type { Table } from "@shigomori/engine/StoreChanges";
import * as Terrier from "@shigomori/engine/Terrier";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as GitWatcher from "./GitWatcher";
import * as HostPushes from "./HostPushes";
import * as Scripts from "./Scripts";

// Tables that can change the set of projects watched or listed.
const projectTables: readonly Table[] = ["projects", "device_config"];

// Tables an external `sm rm` can touch alongside removing a worktree.
const worktreeTables: readonly Table[] = [
  "projects",
  "worktree_marks",
  "shelf_snapshots",
  "worktree_data",
  "agent_sessions",
  "wt_moves",
];

const wroteAny = (watched: readonly Table[], tables: ReadonlySet<Table>) =>
  watched.some((table) => tables.has(table));

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const pushes = yield* HostPushes.HostPushes;
    const terrier = yield* Terrier.Terrier;
    const scripts = yield* Scripts.Scripts;
    const watcher = yield* Effect.serviceOption(GitWatcher.GitWatcher);
    const follows = yield* FiberSet.make();

    const followProjects = terrier.invalidate.pipe(
      Effect.andThen(scripts.reapRemovedProjects),
      Effect.andThen(
        Option.match(watcher, {
          onNone: () => Effect.void,
          onSome: (it) => it.reconcile,
        }),
      ),
      Effect.ignoreCause,
    );

    // The app's only chance to notice an `sm rm` run in a terminal, which
    // leaves a script the app started there running in a deleted cwd, holding
    // its port.
    const reapRemoved = scripts.reapRemoved.pipe(
      Effect.flatMap((removed) =>
        Effect.forEach(
          removed,
          (worktree) =>
            pushes.publish(scriptsContract, "stoppedForRemovedWorktree", {
              worktreeId: worktree.worktreeId,
              worktreeName: worktree.worktreeName,
              scriptCount: worktree.scriptCount,
            }),
          { discard: true },
        ),
      ),
      Effect.ignoreCause({
        log: "Warn",
        message: "[scripts] reap after external change failed",
      }),
    );

    const changes = yield* (yield* StoreChanges.StoreChanges).subscribe;
    yield* changes.pipe(
      Stream.runForEach((tables) =>
        Effect.gen(function* () {
          if (wroteAny(projectTables, tables)) {
            yield* FiberSet.run(follows, followProjects);
          }
          if (wroteAny(worktreeTables, tables)) {
            yield* FiberSet.run(follows, reapRemoved);
          }
        }),
      ),
      Effect.forkScoped,
    );
  }),
);
