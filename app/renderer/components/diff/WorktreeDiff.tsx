import { useScopedDeviceLabel } from "@/hooks/remote/useHostScope";
import { useSearch } from "@tanstack/react-router";
import { useRouteWorktree } from "@/hooks/worktrees/useRouteWorktree";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { worktreeSyncView } from "@shigomori/ui/lib/syncState.ts";
import type { Worktree } from "@shigomori/contracts/schemas";
import { GitPageSidebar } from "@/components/worktreeDetail/git/GitPageSidebar";
import { GitPageActions } from "@/components/worktreeDetail/git/GitPageActions";
import { BranchBar } from "./BranchBar";
import { CommitComposerView } from "@shigomori/ui/views/diff/CommitComposerView.tsx";
import { DiffPage } from "./DiffPage";
import { WorktreeDiffSubtitleView } from "@shigomori/ui/views/diff/DiffTitlesView.tsx";
import {
  ChangesFooterView,
  CleanTreeMessageView,
} from "@shigomori/ui/views/diff/WorktreeDiffView.tsx";
import { LastCommitStripView } from "@shigomori/ui/views/diff/LastCommitStripView.tsx";
import { WorktreeMissingView } from "@shigomori/ui/views/shared/WorktreeMissingView.tsx";
import { useChangesActions } from "./useChangesActions";

export function WorktreeDiff() {
  const { projectId, worktreeId, nav, worktree, goBack, missing } =
    useRouteWorktree();
  const { amend } = useSearch({ strict: false }) as { amend?: true };
  // In the route's search, so the page and the row menu that opens it agree.
  const setAmending = (on: boolean) =>
    nav.toDiff(projectId, worktreeId, { amend: on, replace: true });

  if (!worktree) {
    return <WorktreeMissingView {...missing} />;
  }

  return (
    <WorktreeChanges
      worktree={worktree}
      onBack={goBack}
      amendRequested={amend === true}
      setAmending={setAmending}
    />
  );
}

// Split from the route component so the change hooks mount only once the
// worktree resolved.
function WorktreeChanges({
  worktree,
  onBack,
  amendRequested,
  setAmending,
}: {
  worktree: Worktree;
  onBack: () => void;
  amendRequested: boolean;
  setAmending: (on: boolean) => void;
}) {
  const deviceLabel = useScopedDeviceLabel();
  const { diff, changedCount, controls, sendShortcut, lastCommit, composer } =
    useChangesActions(worktree, amendRequested, setAmending);

  return (
    <DiffPage
      diff={diff}
      onBack={onBack}
      worktree={worktree}
      title="Uncommitted changes"
      subtitle={
        <WorktreeDiffSubtitleView
          changedCount={changedCount}
          worktreeName={worktree.name}
        />
      }
      emptyMessage={
        controls.failed ? (
          "Couldn't read the changes."
        ) : (
          <CleanTreeMessageView
            owed={worktreeSyncView(worktree).owed}
            shortcut={sendShortcut}
          />
        )
      }
      changes={controls}
      sidebarActions={<GitPageActions worktree={worktree} />}
      renderSidebar={(fileList) => (
        <GitPageSidebar worktree={worktree} tab="changes" files={fileList} />
      )}
      footer={
        <ChangesFooterView
          branchBar={<BranchBar worktree={worktree} />}
          lastCommit={lastCommit && <LastCommitStripView {...lastCommit} />}
          composer={composer && <CommitComposerView {...composer} />}
          readOnlyNote={
            controls.readOnly ? peerReadOnlyNote(deviceLabel) : null
          }
        />
      }
    />
  );
}
