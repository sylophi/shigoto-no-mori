import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { usePullRequestStack } from "@/hooks/pullRequests/usePullRequestStack";
import { useTitleEdit } from "@/hooks/worktrees/useTitleEdit";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { useWorktreePullRequest } from "@/hooks/worktrees/useWorktreePullRequest";
import {
  hasWorktreeData,
  type PullRequest,
  type PullRequestDetail,
  type Worktree,
} from "@shigomori/contracts/schemas";
import { BranchTitle } from "./branch/BranchTitle";
import { PullRequestStateLabelView } from "@shigomori/ui/views/worktreeDetail/pullRequests/PullRequestStateLabelView.tsx";
import { StackListView } from "@shigomori/ui/views/worktreeDetail/pullRequests/StackListView.tsx";
import { PullRequestTitleLinkView } from "@shigomori/ui/views/worktreeDetail/pullRequests/PullRequestTitleLinkView.tsx";
import { MERGE_VERB } from "@shigomori/ui/views/worktreeDetail/pullRequests/pullRequestShared.ts";
import {
  UntitledHeaderView,
  WorktreeHeaderView,
} from "@shigomori/ui/views/worktreeDetail/WorktreeHeaderView.tsx";
import { GithubLinkView } from "@shigomori/ui/views/worktreeDetail/GithubLinkView.tsx";

export function WorktreeHeader({
  worktree,
  title,
  pr,
  githubPage,
}: {
  worktree: Worktree;
  title: string | null;
  pr: PullRequest | PullRequestDetail | null;
  githubPage: string | null;
}) {
  const github = githubPage !== null && <GithubLinkView url={githubPage} />;
  if (title === null) {
    return (
      <UntitledHeaderView
        branchTitle={<BranchTitle worktree={worktree} />}
        github={github}
      />
    );
  }
  return (
    <TitledHeader worktree={worktree} title={title} pr={pr} github={github} />
  );
}

function TitledHeader({
  worktree,
  title,
  pr,
  github,
}: {
  worktree: Worktree;
  title: string;
  pr: PullRequest | PullRequestDetail | null;
  github: React.ReactNode;
}) {
  const nav = useWorktreeNav();
  const { data } = useWorktreePullRequest(worktree.projectId, worktree.branch, {
    enabled: pr !== null,
  });
  const projectStack = usePullRequestStack(worktree.projectId, worktree.branch);
  // Only the PR that names the work. One it doesn't own (a fork's) keeps to its
  // section.
  const detail = pr ? data : undefined;
  const stack = pr ? projectStack : null;
  const { canCommand } = useCommandAccess();
  // A merged or closed PR's title stays as GitHub has it.
  const titleEdit = useTitleEdit(
    worktree,
    hasWorktreeData(worktree) && (!pr || pr.state === "OPEN"),
  );
  return (
    <WorktreeHeaderView
      title={title}
      titleEdit={titleEdit}
      pr={
        pr
          ? {
              titleLink: (
                <PullRequestTitleLinkView
                  pr={pr}
                  aria-label={`Open pull request #${pr.number} on GitHub`}
                  data-no-hit-area
                  className="shrink-0 font-normal text-muted-foreground/60"
                >
                  #{pr.number}
                </PullRequestTitleLinkView>
              ),
              stateLabel: <PullRequestStateLabelView pr={pr} pill />,
              base: pr.baseRefName,
              mergeVerb: MERGE_VERB[pr.state],
              author: detail?.authorLogin,
            }
          : undefined
      }
      branchTitle={<BranchTitle worktree={worktree} subtitle />}
      github={github}
      stack={
        stack
          ? {
              name: `Stack, ${stack.index + 1} of ${stack.entries.length}`,
              list: <StackListView worktree={worktree} stack={stack} />,
            }
          : undefined
      }
      diff={
        detail
          ? {
              changedFiles: detail.changedFiles,
              additions: detail.additions,
              deletions: detail.deletions,
              onClick: () => nav.toPrDiff(worktree.projectId, worktree.id),
            }
          : undefined
      }
      branchKey={`${worktree.branch}:${canCommand}`}
    />
  );
}
