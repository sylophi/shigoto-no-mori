import type {
  UnknownProjectError,
  UnknownWorktreeError,
  WorktreeSettingUpError,
} from "@shigomori/contracts/errors";
import type {
  CarryOverCandidate,
  CarryOverStat,
  CreateWorktreeResult,
  DeleteStackResult,
  DeleteWorktreeResult,
  ExpectedHead,
  MovedSource,
  Worktree,
} from "@shigomori/contracts/schemas";
import type { SyncWorktreeFolderEntry } from "@shigomori/contracts/modules/sync";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import type * as Git from "@shigomori/engine/Git";
import { PeerReach } from "@host/ipc/PeerReach";
import { MirrorEngine } from "@host/mirror/MirrorEngine";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import type * as Engine from "./Engine";
import * as HostPushes from "./HostPushes";
import * as Scripts from "./Scripts";
import * as Views from "./Views";
import type { WorktreeBusyError } from "./scripts/documents";
import {
  type CarryOverCheckout,
  type FolderReadError,
  makeCarryOver,
} from "./worktrees/carryOver";
import type {
  MirroredCopyError,
  RunningWorkError,
  NotMirrorCopyError,
  ScriptsRunningError,
} from "./worktrees/documents";
import {
  type CreateFailure,
  type CreateInput,
  type CreateNotifiers,
  makeCreating,
} from "./worktrees/creating";
export { listView, showRow } from "./worktrees/documents";
import { makeMoving } from "./worktrees/moving";
import { makeRemoving, type RemoveInput } from "./worktrees/removing";

type ChangeError =
  | UnknownProjectError
  | UnknownWorktreeError
  | Engine.EngineCallError
  | WorktreeBusyError
  | WorktreeSettingUpError;

export class Worktrees extends Context.Service<
  Worktrees,
  {
    readonly carryOverCheckouts: (
      projectId: string,
      projectPath: string,
    ) => Effect.Effect<CarryOverCheckout[]>;
    readonly carryOverCandidates: (
      checkouts: readonly CarryOverCheckout[],
      relative: string,
      options?: { ruleIgnored?: boolean },
    ) => Effect.Effect<CarryOverCandidate[], FolderReadError>;
    readonly carryOverStats: (
      checkouts: readonly CarryOverCheckout[],
      paths: readonly string[],
    ) => Effect.Effect<Record<string, CarryOverStat>>;
    readonly worktreeFolder: (
      worktreePath: string,
      relative: string,
      ruleIgnored: boolean,
    ) => Effect.Effect<
      SyncWorktreeFolderEntry[],
      FolderReadError | Git.GitError
    >;
    readonly ignoredPaths: (
      worktreePath: string,
    ) => Effect.Effect<string[], Git.GitError>;
    // Run on the caller's engine, which a proof's sandbox stands in for.
    readonly create: (
      input: CreateInput,
      notify: CreateNotifiers,
      options?: { readonly resolveOn?: "created" | "exit" },
    ) => Effect.Effect<CreateWorktreeResult, CreateFailure, Engine.Services>;
    readonly adopt: (
      input: {
        readonly projectId: string;
        readonly worktreeId: string;
        readonly force: boolean;
      },
      notify: CreateNotifiers,
    ) => Effect.Effect<CreateWorktreeResult, CreateFailure, Engine.Services>;
    readonly createHeld: (
      input: CreateInput & { readonly branchName: string },
      notify: CreateNotifiers,
    ) => Effect.Effect<
      { readonly worktree: Worktree; readonly keep: Effect.Effect<void> },
      CreateFailure,
      Engine.Services | Scope.Scope
    >;
    // Moves and removals name the worktree by its id or one it had before a
    // move.
    readonly relocate: (input: {
      readonly projectId: string;
      readonly worktreeId: string;
      readonly destinationPath: string;
    }) => Effect.Effect<
      Worktree,
      ChangeError | RunningWorkError | MirroredCopyError,
      Engine.Services
    >;
    readonly rename: (input: {
      readonly projectId: string;
      readonly worktreeId: string;
      readonly name: string;
    }) => Effect.Effect<
      Worktree,
      ChangeError | RunningWorkError | MirroredCopyError,
      Engine.Services
    >;
    // expect and expectHead are checked before the scripts stop and again right
    // before the delete. oneSide doesn't take the mirror's other side too.
    readonly remove: (
      input: RemoveInput & {
        readonly refuseRunningScripts?: boolean | undefined;
        readonly expect?: MovedSource | undefined;
        readonly expectHead?: ExpectedHead | undefined;
        readonly mirrorCopy?: boolean | undefined;
        readonly oneSide?: boolean | undefined;
      },
    ) => Effect.Effect<
      DeleteWorktreeResult,
      ChangeError | ScriptsRunningError | NotMirrorCopyError,
      Engine.Services
    >;
    readonly removeStack: (
      input: RemoveInput,
    ) => Effect.Effect<DeleteStackResult, ChangeError, Engine.Services>;
    // Its cleanup gets a minute, and the removal goes on without it when it
    // fails.
    readonly forceRemove: (input: {
      readonly projectId: string;
      readonly worktreeId: string;
    }) => Effect.Effect<void, ChangeError, Engine.Services>;
  }
>()("sm/host/Worktrees") {}

const make = Effect.gen(function* () {
  const host = Context.pick(
    HostPushes.HostPushes,
    MirrorEngine,
    MirrorLedger,
    PeerReach,
    Scripts.Scripts,
    Views.ViewShares,
  )(
    yield* Effect.context<
      | HostPushes.HostPushes
      | MirrorEngine
      | MirrorLedger
      | PeerReach
      | Scripts.Scripts
      | Views.ViewShares
    >(),
  );
  const removing = yield* makeRemoving(host);
  return Worktrees.of({
    ...(yield* makeCarryOver),
    ...(yield* makeCreating(removing)),
    ...(yield* makeMoving(host)),
    ...removing,
  });
});

export const layer = Layer.effect(Worktrees, make);
