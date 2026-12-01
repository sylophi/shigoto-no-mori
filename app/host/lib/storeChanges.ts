import { gitContract } from "@shigomori/contracts/modules/git";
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

// The usage log and the shared settings have pushes of their own, and the
// device-wide sweep a change here sets off would refetch every page.
const forest: readonly Table[] = [
  "projects",
  "project_order",
  "worktree_marks",
  "shelf_snapshots",
  "device",
  "device_config",
  "project_config",
  "worktree_data",
  "script_sort",
  "script_lists",
  "agent_sessions",
];

// An explicit invalidation push, since React Query refetches only on a blur
// to focus transition, and the window may stay focused while an agent works.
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
    yield* FiberSet.run(follows, followProjects);
    yield* changes.pipe(
      Stream.filter((tables) => forest.some((table) => tables.has(table))),
      Stream.runForEach(() =>
        Effect.gen(function* () {
          yield* pushes.publish(gitContract, "externalChange", undefined);
          yield* FiberSet.run(follows, followProjects);
          yield* FiberSet.run(follows, reapRemoved);
        }),
      ),
      Effect.forkScoped,
    );
  }),
);
