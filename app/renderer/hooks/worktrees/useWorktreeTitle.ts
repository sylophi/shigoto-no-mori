import { useProjectPullRequests } from "@/hooks/projects/useProjectPullRequests";
import { useWorktreePullRequest } from "@/hooks/worktrees/useWorktreePullRequest";
import {
  isOwnPullRequest,
  mappedPullRequest,
  worktreeName,
  worktreeTitle,
} from "@shigomori/ui/lib/worktreeTitle.ts";
import type {
  PullRequest,
  PullRequestDetail,
  Worktree,
} from "@shigomori/contracts/schemas";

// Only the page's own lookup brings the body, so a worktree with an open PR
// shows no description until it answers, rather than flash the local one it
// is about to replace.
export function useWorktreeTitle(worktree: Worktree): {
  title: string | null;
  description: string | null;
  pullRequestBody: string | undefined;
  pullRequest: PullRequest | PullRequestDetail | null;
} {
  const { data: detail } = useWorktreePullRequest(
    worktree.projectId,
    worktree.branch,
    { enabled: !worktree.detached },
  );
  const mapped = useMappedPullRequest(worktree);
  // The lookup's answer wins over the map's, a null included: it is fresher.
  const pr = detail === undefined ? mapped : detail;
  const body = shownText(detail?.body);
  const own = isOwnPullRequest(worktree, pr) ? pr : null;
  const open = own?.state === "OPEN";
  return {
    title: worktreeTitle(worktree, pr),
    description: open
      ? body
      : (shownText(worktree.description) ?? (own ? body : null)),
    pullRequestBody: open ? (detail?.bodySource ?? detail?.body) : undefined,
    pullRequest: own,
  };
}

// A PR template nobody filled in is only HTML comments.
function shownText(markdown: string | undefined): string | null {
  return markdown?.replace(/<!--[\s\S]*?-->/g, "").trim() || null;
}

function useMappedPullRequest(worktree: Worktree) {
  const { data: projectPrs } = useProjectPullRequests(worktree.projectId);
  return mappedPullRequest(projectPrs, worktree);
}

// The project map alone, so a back button costs no lookup of its own.
export function useWorktreeName(worktree: Worktree): string {
  return worktreeName(
    worktree,
    useProjectPullRequests(worktree.projectId).data,
  );
}
