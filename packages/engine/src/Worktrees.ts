import type { ExpectedHead, MovedSource } from "@shigomori/contracts/schemas";
import {
  UnknownProjectError,
  UnknownWorktreeError,
} from "@shigomori/contracts/errors";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import { type AgentSession } from "./agentSessions.ts";
import type { CheckoutUnfinished, HookFailed } from "./CloneCheckout.ts";
import * as Git from "./Git.ts";
import type { CheckoutConfig } from "./gitIndex.ts";
import * as Lifecycle from "./Lifecycle.ts";
import type { PortInfo, PortPoolConfig } from "./ports.ts";
import * as Registry from "./Registry.ts";
import type { RegisteredProject } from "./Registry.ts";
import type * as GitHub from "./GitHub.ts";
import type { TerrierRefused } from "./Terrier.ts";
import { makeListing } from "./worktrees/listing.ts";
import { makeStatusCard } from "./worktrees/statusCard.ts";
import { makeResolving } from "./worktrees/resolving.ts";
import { makeDescribing } from "./worktrees/describing.ts";
import { makeCreating } from "./worktrees/creating.ts";
import { makeRemoving } from "./worktrees/removing.ts";
import { makeKept } from "./worktrees/kept.ts";
import { makeMoving } from "./worktrees/moving.ts";
import { makeAdopting } from "./worktrees/adopting.ts";
import { makeRelocating } from "./worktrees/relocating.ts";
import {
  CaptureNotCarried,
  CleanupFailed,
  type Created,
  DescribeRefused,
  type Described,
  type DescribedOwn,
  type DescriptionView,
  DirtyWorktree,
  type Here,
  type IdentityRow,
  type Listing,
  type Located,
  MarkRefused,
  OrphanedWorktree,
  type PrimaryTarget,
  PullRequestHoldsDescription,
  PullRequestNeedsTitle,
  PullRequestUnchecked,
  RelocateRefused,
  type Relocated,
  type Removed,
  type Reporter,
  type StatusCard,
  type Target,
  TargetError,
  type WorktreeIdentity,
  WorktreeRefused,
  type WorktreeRow,
} from "./worktrees/documents.ts";
export {
  CaptureNotCarried,
  CleanupFailed,
  DescribeRefused,
  DirtyWorktree,
  MarkRefused,
  OrphanedWorktree,
  PullRequestHoldsDescription,
  PullRequestNeedsTitle,
  PullRequestUnchecked,
  RelocateRefused,
  TargetError,
  WorktreeRefused,
  cleanupErrorOf,
  isShelfable,
  projectsHint,
  trimGoSpace,
} from "./worktrees/documents.ts";
export type {
  Cloned,
  Created,
  DescriptionView,
  Here,
  IdentityRow,
  Listing,
  Located,
  PrimaryTarget,
  Removed,
  Reporter,
  StatusCard,
  Target,
  WorktreeEvent,
  WorktreeIdentity,
  WorktreeRow,
} from "./worktrees/documents.ts";

export class Worktrees extends Context.Service<
  Worktrees,
  {
    readonly identities: (
      project: RegisteredProject,
    ) => Effect.Effect<ReadonlyArray<WorktreeIdentity>, Git.GitError>;
    readonly identityList: (
      projects: ReadonlyArray<RegisteredProject>,
      options: { readonly primaryRef: boolean },
    ) => Effect.Effect<Listing<IdentityRow>>;
    readonly identityRow: (
      located: Located,
      options: { readonly primaryRef: boolean },
    ) => Effect.Effect<IdentityRow>;
    readonly list: (
      projects: ReadonlyArray<RegisteredProject>,
    ) => Effect.Effect<Listing<WorktreeRow>>;
    readonly row: (
      located: Located,
      options?: { readonly settle?: boolean },
    ) => Effect.Effect<WorktreeRow>;
    readonly status: (
      located: Located,
      options: { readonly pullRequest: boolean },
    ) => Effect.Effect<StatusCard>;
    readonly poolPorts: (path: string) => Effect.Effect<{
      readonly config: PortPoolConfig;
      readonly ports: ReadonlyArray<PortInfo>;
    }>;
    readonly portPoolActive: (
      worktree: Pick<WorktreeIdentity, "path" | "isExternal">,
      installed?: Effect.Effect<boolean>,
    ) => Effect.Effect<boolean>;

    readonly here: (cwd: string) => Effect.Effect<Here>;
    readonly nowhere: Effect.Effect<Here>;
    readonly resolveProject: (
      here: Here,
      ref: string | undefined,
    ) => Effect.Effect<Registry.ListedProject, TargetError>;
    readonly resolveProjectById: (
      here: Here,
      projectId: string,
    ) => Effect.Effect<Registry.ListedProject, UnknownProjectError>;
    readonly resolveProjectRef: (
      here: Here,
      ref: Pick<Target, "project" | "projectId">,
    ) => Effect.Effect<
      Registry.ListedProject,
      TargetError | UnknownProjectError | Git.GitError
    >;
    readonly resolveById: (
      here: Here,
      ids: { readonly projectId?: string; readonly worktreeId: string },
    ) => Effect.Effect<Located, UnknownProjectError | UnknownWorktreeError>;
    readonly resolve: (
      here: Here,
      target: Target,
    ) => Effect.Effect<
      Located,
      TargetError | UnknownWorktreeError | UnknownProjectError | Git.GitError
    >;

    readonly setShelved: (
      worktree: WorktreeIdentity,
      on: boolean,
    ) => Effect.Effect<void, MarkRefused>;
    readonly setAutoPull: (
      worktree: WorktreeIdentity,
      on: boolean,
    ) => Effect.Effect<void>;
    readonly setBase: (
      located: Located,
      base: string | null,
    ) => Effect.Effect<void, Git.GitRefusedError | Git.GitError>;
    readonly description: (
      located: Located,
    ) => Effect.Effect<DescriptionView, DescribeRefused>;
    readonly scriptContext: (
      located: Located,
    ) => Effect.Effect<Lifecycle.ScriptContext>;
    readonly describe: (
      located: Located,
      change: { readonly title?: string; readonly description?: string },
    ) => Effect.Effect<
      DescribedOwn,
      DescribeRefused | PullRequestHoldsDescription | PullRequestUnchecked
    >;
    readonly describeOrEditPullRequest: (
      located: Located,
      change: { readonly title?: string; readonly description?: string },
    ) => Effect.Effect<
      Described,
      | DescribeRefused
      | PullRequestNeedsTitle
      | PullRequestUnchecked
      | GitHub.GitHubCliError
    >;

    readonly destination: (
      project: RegisteredProject,
      name: string,
    ) => Effect.Effect<
      { readonly name: string; readonly path: string; readonly taken: boolean },
      WorktreeRefused | Git.GitError
    >;
    readonly create: (
      project: RegisteredProject,
      input: {
        readonly name?: string | undefined;
        readonly branch?: string | undefined;
        readonly base?: string | undefined;
        readonly checkout?: boolean | undefined;
        readonly skipSetup?: boolean | undefined;
        readonly agentSession?:
          | Pick<AgentSession, "harness" | "session" | "state">
          | undefined;
        readonly clone?: boolean | undefined;
        readonly ignoredFilesFollow?: ReadonlyArray<string> | undefined;
        readonly checkoutConfig?: CheckoutConfig | undefined;
      },
      reporter: Reporter,
    ) => Effect.Effect<
      Created,
      WorktreeRefused | CheckoutUnfinished | HookFailed | Git.GitError
    >;
    readonly adopt: (
      located: Located,
      options: { readonly force: boolean },
      reporter: Reporter,
    ) => Effect.Effect<
      Created,
      | WorktreeRefused
      | DirtyWorktree
      | OrphanedWorktree
      | CheckoutUnfinished
      | HookFailed
      | Git.GitError
    >;
    readonly setup: (
      located: Located,
      reporter: Reporter,
    ) => Effect.Effect<{
      readonly ran: ReadonlyArray<string>;
      readonly failures: ReadonlyArray<Lifecycle.ScriptFailure>;
    }>;
    readonly remove: (
      located: Located,
      options: {
        readonly force: boolean;
        readonly keepBranch: boolean;
        readonly skipCleanup: boolean;
        readonly preflighted?: boolean;
        readonly cleanupWithin?: Duration.Input;
        readonly expect?: MovedSource;
        readonly expectHead?: ExpectedHead;
      },
      reporter: Reporter,
    ) => Effect.Effect<
      Removed,
      | WorktreeRefused
      | DirtyWorktree
      | CleanupFailed
      | OrphanedWorktree
      | Git.GitError
      | PlatformError.PlatformError
    >;
    readonly refuseChangedSince: (
      located: Located,
      expect: MovedSource,
    ) => Effect.Effect<void, WorktreeRefused | Git.GitError>;
    readonly head: (
      located: Located,
    ) => Effect.Effect<ExpectedHead | undefined, Git.GitError>;
    readonly refuseHeadMoved: (
      located: Located,
      expect: ExpectedHead,
    ) => Effect.Effect<void, WorktreeRefused | Git.GitError>;
    readonly deletesBranch: (
      located: Located,
      keepBranch: boolean,
    ) => Effect.Effect<boolean>;
    readonly checkRemovable: (
      located: Located,
      force: boolean,
    ) => Effect.Effect<void, WorktreeRefused | DirtyWorktree>;
    readonly move: (
      located: Located,
      destination: string,
    ) => Effect.Effect<
      { readonly worktree: WorktreeRow; readonly previousId: string },
      WorktreeRefused | Git.GitError
    >;
    readonly rename: (
      project: RegisteredProject,
      worktreeId: string,
      name: string,
    ) => Effect.Effect<
      { readonly worktree: WorktreeRow; readonly previousId: string },
      WorktreeRefused | UnknownWorktreeError | Git.GitError
    >;
    readonly carryLease: (
      fromPath: string,
      moved: WorktreeIdentity,
    ) => Effect.Effect<void>;
    readonly resumeMoves: Effect.Effect<void>;
    readonly interruptedMoves: Effect.Effect<
      ReadonlyArray<{
        readonly fromPath: string;
        readonly toPath: string;
        readonly projectId: string;
      }>
    >;
    readonly primaryTarget: (
      project: RegisteredProject,
    ) => Effect.Effect<PrimaryTarget>;
    // Leaves the dirty capture ref because it may hold the only copy of
    // uncommitted work.
    readonly forgetKept: (
      project: RegisteredProject,
      worktreeId: string,
    ) => Effect.Effect<void>;
    readonly relink: (
      project: RegisteredProject,
      moved: ReadonlyMap<string, string>,
    ) => Effect.Effect<void, Git.GitError | CaptureNotCarried>;
    readonly keptUnder: (
      project: RegisteredProject,
      worktreeId: string,
    ) => Effect.Effect<boolean, Git.GitError | Git.RefUnreadable>;
    readonly relocationPlan: (
      project: RegisteredProject,
      proposed: {
        readonly worktreeLayout?: string | undefined;
        readonly customWorktreePath?: string | undefined;
      },
    ) => Effect.Effect<
      ReadonlyArray<{
        readonly worktreeId: string;
        readonly destination: string;
        readonly inPlace: boolean;
      }>,
      Git.GitError
    >;
    readonly rekey: (
      project: RegisteredProject,
      from: string,
      toPath: string,
      options?: {
        readonly expect?: string | null;
        readonly back?: boolean;
        readonly fromPath?: string;
      },
    ) => Effect.Effect<string, CaptureNotCarried>;
    readonly movedTo: (
      fromPath: string,
    ) => Effect.Effect<Option.Option<string>>;
    readonly movedIds: Effect.Effect<ReadonlyMap<string, string>>;
    readonly relocateProject: (
      project: Registry.ListedProject,
      destination: string,
    ) => Effect.Effect<
      Relocated,
      | RelocateRefused
      | UnknownProjectError
      | Registry.ProjectPathTaken
      | TerrierRefused
    >;
  }
>()("sm/engine/Worktrees") {}

const make = Effect.gen(function* () {
  const listing = yield* makeListing;
  const statusCard = yield* makeStatusCard({ listing });
  const kept = yield* makeKept;
  const resolving = yield* makeResolving({ listing, kept });
  const describing = yield* makeDescribing({ listing });
  const creating = yield* makeCreating({
    listing,
    statusCard,
    kept,
    describing,
  });
  const removing = yield* makeRemoving({ listing, creating, kept });
  const moving = yield* makeMoving({ listing, creating, removing, kept });
  const adopting = yield* makeAdopting({ listing, creating, removing, kept });
  const relocating = yield* makeRelocating({ listing, kept, moving });
  return Worktrees.of({
    ...listing,
    ...statusCard,
    ...resolving,
    ...describing,
    ...creating,
    ...removing,
    ...moving,
    ...adopting,
    ...relocating,
    // Do not spread kept because kept.rekey would overwrite moving.rekey.
    keptUnder: kept.keptUnder,
    movedTo: kept.movedTo,
    movedIds: kept.movedIds,
    forgetKept: kept.forgetRows,
  });
});

export const layer = Layer.effect(Worktrees, make);
