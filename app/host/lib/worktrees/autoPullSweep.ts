// "Nothing of its own" is checked right before the merge, not read from a
// cached row: the mark is a standing permission and the row can be stale.
// A worktree with an app-started script is left alone: the tree moving under
// a running dev server is one way a pull the user never clicked could bite.
import * as Git from "@shigomori/engine/Git";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { WorktreeIdentity } from "@shigomori/contracts/schemas";
import { changing } from "../Engine";

type AutoPullSkipReason =
  | "detached"
  | "no-upstream"
  | "synced"
  | "ahead"
  | "dirty"
  | "busy";

type AutoPullOutcome =
  | { kind: "pulled"; commits: number }
  | { kind: "skipped"; reason: AutoPullSkipReason }
  | { kind: "failed"; message: string };

const skipped = (reason: AutoPullSkipReason): AutoPullOutcome => ({
  kind: "skipped",
  reason,
});

// `busy` is required so no caller forgets to ask: git cannot see app-started
// processes or a move or removal under way.
const autoPullWorktree = Effect.fnUntraced(function* (
  worktree: Pick<WorktreeIdentity, "projectId" | "id" | "path" | "detached">,
  options: { busy: () => boolean },
) {
  if (worktree.detached) return skipped("detached");
  const upstream = yield* (yield* Git.Git).aheadBehind(worktree.path, "@{u}");
  if (Option.isNone(upstream)) return skipped("no-upstream");
  const counts = upstream.value;
  if (counts.behind === 0) return skipped("synced");
  if (counts.ahead > 0) return skipped("ahead");
  if (options.busy()) return skipped("busy");
  return yield* changing(
    Effect.gen(function* () {
      const git = yield* Git.Git;
      if (yield* git.hasUncommittedOrUntracked(worktree.path)) {
        return skipped("dirty");
      }
      yield* git.fastForwardToUpstream(worktree.path);
      return { kind: "pulled", commits: counts.behind } as AutoPullOutcome;
    }),
    { projectId: worktree.projectId, worktreeId: worktree.id },
    "autoPull",
  ).pipe(
    Effect.catchTag(
      ["DataDirMoving", "DataDirMoved", "DataDirLockUnavailable"],
      () => Effect.succeed(skipped("busy")),
    ),
    Effect.catch((error) =>
      Effect.succeed<AutoPullOutcome>({
        kind: "failed",
        message: error.message,
      }),
    ),
  );
});

interface AutoPullSweepResult {
  pulled: { worktree: WorktreeIdentity; commits: number }[];
  failed: { worktree: WorktreeIdentity; message: string }[];
}

// Sequential: marked worktrees are rare, and one git at a time keeps the
// sweep from stacking onto the row probes the same fetch triggered.
export const sweepAutoPull = Effect.fnUntraced(function* (
  identities: readonly WorktreeIdentity[],
  isBusy: (worktreeId: string) => boolean,
) {
  const result: AutoPullSweepResult = { pulled: [], failed: [] };
  for (const worktree of identities) {
    if (!worktree.autoPull) continue;
    const outcome = yield* autoPullWorktree(worktree, {
      busy: () => isBusy(worktree.id),
    });
    if (outcome.kind === "pulled") {
      result.pulled.push({ worktree, commits: outcome.commits });
    } else if (outcome.kind === "failed") {
      result.failed.push({ worktree, message: outcome.message });
    }
  }
  return result;
});
