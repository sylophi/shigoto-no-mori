// A worktree's mirror stops before its delete's cleanup, so the other device
// never syncs what a cleanup script writes or a half-deleted worktree.
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export type DeleteEnd = "gone" | "kept" | "short";

export type Stopped = (end: DeleteEnd) => Effect.Effect<void>;

export class MirrorsOnDelete extends Context.Service<
  MirrorsOnDelete,
  {
    readonly stop: (worktree: {
      readonly projectId: string;
      readonly worktreeId: string;
    }) => Effect.Effect<Stopped, unknown>;
  }
>()("sm/engine/MirrorsOnDelete") {}
