import { lazy, Suspense, useState } from "react";
import { GitPullRequest } from "lucide-react";
import { useRepoMergeConfig } from "@/hooks/githubCli/useRepoMergeConfig";

const CreatePullRequestDialog = lazy(() =>
  import("@/components/newPullRequest/CreatePullRequestDialog").then((m) => ({
    default: m.CreatePullRequestDialog,
  })),
);
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useWorktreePullRequest } from "@/hooks/worktrees/useWorktreePullRequest";
import type { Worktree } from "@shigomori/contracts/schemas";
import { SyncActionButtonView } from "@shigomori/ui/views/worktreeDetail/SyncActionButtonView.tsx";

// Only in a repo on GitHub, since the merge config only reads there.
export function CreatePullRequestPill({
  worktree,
  ownCommits,
}: {
  worktree: Worktree;
  ownCommits: number;
}) {
  const [open, setOpen] = useState(false);
  const { canCommand } = useCommandAccess();
  const offered =
    !worktree.isPrimary &&
    !worktree.detached &&
    !worktree.mergedIntoPrimary &&
    worktree.primaryBranch !== undefined &&
    worktree.branch !== worktree.primaryBranch &&
    ownCommits > 0;
  const { data: pr } = useWorktreePullRequest(
    worktree.projectId,
    worktree.branch,
    { enabled: offered },
  );
  const { data: repoConfig } = useRepoMergeConfig(worktree.projectId);
  if (!canCommand || !offered || pr !== null || !repoConfig) return null;
  return (
    <>
      <SyncActionButtonView
        tone="emerald"
        icon={GitPullRequest}
        label="Create pull request"
        pending={false}
        onClick={() => setOpen(true)}
      />
      {open && (
        <Suspense fallback={null}>
          <CreatePullRequestDialog
            worktree={worktree}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
