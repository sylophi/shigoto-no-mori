// The layer's close is the quit's stop of every run.
import type { WorktreeSettingUpError } from "@shigomori/contracts/errors";
import type {
  RunningScript,
  RunningScripts,
  ScriptFeedEvent,
} from "@shigomori/contracts/schemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import type * as EngineScripts from "@shigomori/engine/Scripts";
import type { NoScriptShell } from "@shigomori/engine/Shells";
import type * as EngineWorktrees from "@shigomori/engine/Worktrees";
import type {
  Mark,
  RunArgs,
  RunningScriptWorktree,
  ScriptRefusedError,
  WorktreeBusyError,
} from "./scripts/documents";
import { type MarkKind, makeMarks } from "./scripts/marks";
import {
  makePackageRuns,
  type UndefinedScriptError,
} from "./scripts/packageRuns";
import { makeRemoving } from "./scripts/removing";
import { type LifecycleRuns, makeRuns } from "./scripts/runs";
import type { PtySpawnError } from "./scripts/ScriptRuns";
import { makeUnderWay, type ScriptsBusy } from "./scripts/underWay";

export class Scripts extends Context.Service<
  Scripts,
  {
    readonly start: (
      args: RunArgs,
    ) => Effect.Effect<
      string,
      ScriptRefusedError | PtySpawnError | NoScriptShell
    >;
    readonly startPackage: (
      located: EngineWorktrees.Located,
      scriptName: string,
    ) => Effect.Effect<string, PackageRunError>;
    readonly write: (runId: string, data: string) => void;
    readonly resize: (runId: string, cols: number, rows: number) => void;
    // False when it is not running here.
    readonly cancel: (runId: string) => Effect.Effect<boolean>;
    // The runs up, and the last run of each slot once it ended.
    readonly list: () => RunningScripts;
    readonly running: () => ReadonlyArray<RunningScript>;
    // A run's output from `after` on, ending with its exit. Empty for a run
    // this host does not know.
    readonly follow: (
      runId: string,
      after: number | undefined,
    ) => Stream.Stream<ScriptFeedEvent>;
    // Forgets a run that ended.
    readonly clear: (runId: string) => void;
    readonly forgetWorktree: (worktreeId: string) => void;
    readonly worktrees: () => ReadonlyArray<RunningScriptWorktree>;
    readonly runningIn: (worktreeId: string) => number;
    readonly lifecycleRuns: Effect.Effect<LifecycleRuns>;
    readonly stopWorktree: (worktreeId: string) => Effect.Effect<void>;
    readonly stopProject: (projectId: string) => Effect.Effect<void>;
    readonly stopAll: () => Effect.Effect<void>;
    readonly markCreate: (worktreeId: string) => void;
    readonly clearCreate: (worktreeId: string) => void;
    readonly assertWorktreeMutable: (
      worktreeId: string,
      busyMessage: string,
    ) => Effect.Effect<void, WorktreeBusyError | WorktreeSettingUpError>;
    readonly withDeletesInflight: <A, E, R, E2, R2>(
      worktreeIds: readonly string[],
      mark: Mark,
      run: Effect.Effect<A, E, R>,
      mirrorsAfter: (result: A) => Effect.Effect<unknown, E2, R2>,
    ) => Effect.Effect<
      A,
      E | E2 | WorktreeBusyError | WorktreeSettingUpError,
      R | R2
    >;
    // For a removal or move that stops their scripts itself (a nuke, a data-
    // folder move).
    readonly deleting: (
      worktreeIds: readonly string[],
      kind: MarkKind,
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly deleteIds: () => ReadonlySet<string>;
    readonly removingProject: <A, E, R>(
      projectId: string,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    readonly busy: Effect.Effect<ScriptsBusy>;
    readonly refuseNew: Effect.Effect<void>;
    readonly reapRemoved: Effect.Effect<ReadonlyArray<RunningScriptWorktree>>;
    readonly reapRemovedProjects: Effect.Effect<void>;
  }
>()("sm/host/Scripts") {}

type Options = {
  readonly hurried: () => boolean;
  // Read when the run starts.
  readonly env: () => NodeJS.ProcessEnv;
};

const make = (options: Options) =>
  Effect.gen(function* () {
    const marks = yield* makeMarks;
    const runs = yield* makeRuns({ marks, env: options.env });
    const removing = yield* makeRemoving({ marks, runs });
    const packageRuns = yield* makePackageRuns(runs);
    const { busy, quit } = yield* makeUnderWay({ marks, runs });
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => quit(options.hurried())).pipe(
        Effect.withSpan("Lifetime.stop", {
          attributes: { subsystem: "the scripts" },
        }),
      ),
    );
    return Scripts.of({
      ...runs,
      assertWorktreeMutable: marks.assertMutable,
      markCreate: marks.markCreate,
      clearCreate: marks.clearCreate,
      deleting: marks.deleting,
      deleteIds: marks.deleteIds,
      removingProject: marks.removingProject,
      refuseNew: marks.refuseNew,
      ...removing,
      ...packageRuns,
      busy,
    });
  });

export const layer = (options: Options) => Layer.effect(Scripts, make(options));

type PackageRunError =
  | UndefinedScriptError
  | EngineScripts.NoScripts
  | EngineScripts.UnreadableScripts
  | EngineScripts.ScriptRefused
  | ScriptRefusedError
  | PtySpawnError
  | NoScriptShell;
