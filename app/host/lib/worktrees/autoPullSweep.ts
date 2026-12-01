// "Nothing of its own" is checked right before the merge, not read from a
// cached row: the mark is a standing permission and the row can be stale.
// A worktree with an app-started script is left alone: the tree moving under
// a running dev server is one way a pull the user never clicked could bite.
import * as Git from "@shigomori/engine/Git";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { WorktreeIdentity } from "@shigomori/contracts/schemas";
import { changing } from "../Engine";

// The commits fast-forwarded. `busy` is required so no caller forgets to ask:
// git cannot see app-started processes or a move or removal under way.
export const autoPullWorktree = Effect.fnUntraced(function* (
  worktree: Pick<WorktreeIdentity, "projectId" | "id" | "path" | "detached">,
  busy: () => boolean,
) {
  if (worktree.detached) return 0;
  const upstream = yield* (yield* Git.Git).aheadBehind(worktree.path, "@{u}");
  if (Option.isNone(upstream)) return 0;
  const { ahead, behind } = upstream.value;
  if (behind === 0 || ahead > 0 || busy()) return 0;
  return yield* changing(
    Effect.gen(function* () {
      const git = yield* Git.Git;
      if (yield* git.hasUncommittedOrUntracked(worktree.path)) return 0;
      yield* git.fastForwardToUpstream(worktree.path);
      return behind;
    }),
    { projectId: worktree.projectId, worktreeId: worktree.id },
    "autoPull",
  ).pipe(
    Effect.catchTag(
      ["DataDirMoving", "DataDirMoved", "DataDirLockUnavailable"],
      () => Effect.succeed(0),
    ),
  );
});
