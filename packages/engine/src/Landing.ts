import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as GitHub from "./GitHub.ts";
import type { MergeMethod } from "@shigomori/contracts/schemas/pullRequest";
import type { RegisteredProject } from "./Registry.ts";
import * as Worktrees from "./Worktrees.ts";
import { makePullRequests } from "./landing/pullRequests.ts";
import { makeStacks } from "./landing/stacks.ts";
import { makeCleanup } from "./landing/cleanup.ts";
import { type StackRemoval, makeVerbs } from "./landing/verbs.ts";
import {
  type BranchPullRequest,
  type Cleanup,
  type Done,
  type DoneError,
  type LandError,
  type Landed,
  LandingRefused,
  type MergeError,
  type Merged,
  type RemoveOptions,
  type RemoveStackError,
  type Reporter,
} from "./landing/documents.ts";
export {
  MergePollInterval,
  doneDocument,
  landDocument,
  mergeDocument,
  mergedEvent,
  pullRequestDocument,
  removeStackDocument,
} from "./landing/documents.ts";
export type { Cleanup, Done, Merged, Reporter } from "./landing/documents.ts";
export type { StackRemoval } from "./landing/verbs.ts";

export class Landing extends Context.Service<
  Landing,
  {
    readonly pullRequest: (
      located: Worktrees.Located,
    ) => Effect.Effect<
      BranchPullRequest,
      LandingRefused | GitHub.GitHubCliError | GitHub.GitHubOutputError
    >;
    // A PR that didn't merge on the spot is waited on, except by `number`
    // (the app shows the armed or queued PR itself).
    readonly merge: (
      target:
        | { readonly located: Worktrees.Located }
        | { readonly project: RegisteredProject; readonly number: number },
      options: {
        readonly method?: MergeMethod | undefined;
        readonly stack: boolean;
      },
      reporter: Reporter,
    ) => Effect.Effect<Merged, MergeError>;
    readonly land: (
      located: Worktrees.Located,
      options: RemoveOptions & {
        readonly method?: MergeMethod | undefined;
        readonly stack: boolean;
      },
      reporter: Reporter,
    ) => Effect.Effect<Landed, LandError>;
    readonly planRemoveStack: (
      located: Worktrees.Located,
      options: RemoveOptions,
    ) => Effect.Effect<StackRemoval, RemoveStackError>;
    readonly removeStack: (
      removal: StackRemoval,
      reporter: Reporter,
    ) => Effect.Effect<Cleanup, RemoveStackError>;
    readonly done: (
      located: Worktrees.Located,
      options: { readonly force: boolean },
    ) => Effect.Effect<Done, DoneError>;
  }
>()("sm/engine/Landing") {}

const make = Effect.gen(function* () {
  const pullRequests = yield* makePullRequests;
  const stacks = yield* makeStacks({ pullRequests });
  const cleanup = yield* makeCleanup({ pullRequests });
  const verbs = yield* makeVerbs({ pullRequests, stacks, cleanup });
  return Landing.of(verbs);
});

export const layer = Layer.effect(Landing, make);
