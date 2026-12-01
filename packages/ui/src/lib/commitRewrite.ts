import type { ReactNode } from "react";
import {
  canRewriteCommits,
  type CommitSummary,
  type Worktree,
} from "@shigomori/contracts/schemas";

export interface CommitRewrite {
  canAmend: boolean;
  // Pins HEAD to `head`, the commit the list showed on top.
  reword: { head: string } | null;
  squash: { head: string } | null;
  // The reset is refused if HEAD moved since `head`, so an undo never takes
  // more than the rows it named. `merge` puts the branch back to before the
  // merge, rather than its changes coming back staged.
  undo: { target: string; count: number; head: string; merge: boolean } | null;
}

export type CommitActions = {
  canCommand: boolean;
  undoTo: (undo: NonNullable<CommitRewrite["undo"]>) => void;
  canRevert: boolean;
  pickTargets: Worktree[];
  pending: boolean;
  revert: (commit: CommitSummary) => void;
  cherryPickInto: (target: Worktree, commit: CommitSummary) => void;
  newWorktreeFrom: (commit: CommitSummary) => void;
  squash: (commit: CommitSummary, head: string) => void;
  reword: (commit: CommitSummary, head: string) => void;
  hardResetTo: (commit: CommitSummary) => void;
  dialog: ReactNode;
};

// Only while the affected commits exist nowhere but here and hold no merge,
// since the rewrites replay one parent at a time. An amend keeps a merge's
// parents, so HEAD can be amended either way. `below` is the commit under the
// list's oldest, which a lone commit is undone back to.
export function commitRewriteAt(
  worktree: Worktree,
  commits: readonly CommitSummary[],
  index: number,
  merges: ReadonlyMap<string, string>,
  below: string | undefined,
): CommitRewrite {
  const count = index === 0 ? 1 : index;
  const target =
    index === 0 ? (commits[1]?.hash ?? below) : commits[index]?.hash;
  const head = commits[0]?.hash;
  const rewritable = (n: number) =>
    canRewriteCommits(worktree, n) &&
    !commits.slice(0, n).some((c) => merges.has(c.hash));
  const pinned = head === undefined ? null : { head };
  return {
    canAmend: index === 0 && canRewriteCommits(worktree, 1),
    reword: rewritable(index + 1) ? pinned : null,
    squash:
      commits[index + 1] !== undefined && rewritable(index + 2) ? pinned : null,
    undo:
      head === undefined
        ? null
        : index === 0 && merges.has(head)
          ? canRewriteCommits(worktree, 1)
            ? { target: merges.get(head) ?? "", count: 1, head, merge: true }
            : null
          : target !== undefined && rewritable(count)
            ? { target, count, head, merge: false }
            : null,
  };
}

// A commit off HEAD's line: a search's results and the history before the
// branch.
export const NO_REWRITE: CommitRewrite = {
  canAmend: false,
  undo: null,
  reword: null,
  squash: null,
};
