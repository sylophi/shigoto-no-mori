import { RelativeDate } from "@shigomori/ui/primitives/relative-date.tsx";
import { WorktreeMissingView } from "@shigomori/ui/views/shared/WorktreeMissingView.tsx";
import { GitPageSidebar } from "@/components/worktreeDetail/git/GitPageSidebar";
import { GitPageActions } from "@/components/worktreeDetail/git/GitPageActions";
import { StashMoves } from "@/components/worktreeDetail/git/StashMoves";
import { useWorktreeStashes } from "@/hooks/worktrees/useGitHistory";
import { useRouteWorktree } from "@/hooks/worktrees/useRouteWorktree";
import { useStashDiff } from "@/hooks/worktrees/useWorktreeDiff";
import { DiffPage } from "./DiffPage";

export function StashDiff() {
  const { projectId, hash, worktree, goBack, missing } = useRouteWorktree();
  const diff = useStashDiff(projectId, worktree?.id, hash);
  const { data: stashes = [] } = useWorktreeStashes(worktree);

  if (!worktree) {
    return <WorktreeMissingView {...missing} />;
  }
  const index = stashes.findIndex((s) => s.hash === hash);
  const stash = stashes[index];

  return (
    <DiffPage
      diff={diff}
      onBack={goBack}
      worktree={worktree}
      title={
        stash ? (stash.named ? stash.message : "Stashed changes") : "Stashes"
      }
      subtitle={
        stash && (
          <>
            Stashed <RelativeDate date={stash.date} />
            {!stash.named && ` on top of ${stash.message}`}
          </>
        )
      }
      details={
        stash && (
          <StashMoves
            worktree={worktree}
            stash={stash}
            next={(stashes[index + 1] ?? stashes[index - 1])?.hash}
          />
        )
      }
      sidebarActions={<GitPageActions worktree={worktree} />}
      renderSidebar={(files) => (
        <GitPageSidebar
          worktree={worktree}
          tab="stashes"
          selected={hash}
          files={files}
        />
      )}
      emptyMessage={
        hash
          ? "This stash holds no file changes."
          : "A stash sets your uncommitted changes aside, new files included, and leaves the worktree clean. Restore them here whenever you're ready."
      }
    />
  );
}
