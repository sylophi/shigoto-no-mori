import {
  isFromThisRepository,
  type PullRequest,
  type Worktree,
} from "@shigomori/contracts/schemas";

type TitledWorktree = Pick<Worktree, "title" | "branch" | "primaryBranch">;
type TitlePullRequest = Pick<PullRequest, "title" | "isCrossRepository">;

// A PR on the primary branch is never the checkout's own, and neither is
// a fork's PR the branch was checked out from.
export function isOwnPullRequest<
  P extends Pick<PullRequest, "isCrossRepository">,
>(worktree: TitledWorktree, pr: P | null | undefined): pr is P {
  return (
    pr != null &&
    isFromThisRepository(pr) &&
    worktree.branch !== worktree.primaryBranch
  );
}

export function worktreeTitle(
  worktree: TitledWorktree,
  pr: TitlePullRequest | null | undefined,
): string | null {
  return isOwnPullRequest(worktree, pr) ? pr.title : (worktree.title ?? null);
}

export function worktreeName(
  worktree: TitledWorktree & Pick<Worktree, "detached" | "rebasing">,
  prs: Record<string, PullRequest> | undefined,
): string {
  return (
    worktreeTitle(worktree, mappedPullRequest(prs, worktree)) ??
    worktree.rebasing ??
    worktree.branch
  );
}

export function mappedPullRequest(
  prs: Record<string, PullRequest> | undefined,
  worktree: Pick<Worktree, "branch" | "detached">,
): PullRequest | undefined {
  // hasOwn, since a branch can be named "constructor".
  return !worktree.detached &&
    prs !== undefined &&
    Object.hasOwn(prs, worktree.branch)
    ? prs[worktree.branch]
    : undefined;
}
