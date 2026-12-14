import type { ComponentProps } from "react";
import { useScopedDeviceLabel } from "@/hooks/remote/useHostScope";
import { useSearch } from "@tanstack/react-router";
import { useRouteWorktree } from "@/hooks/worktrees/useRouteWorktree";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { worktreeSyncView } from "@shigomori/ui/lib/syncState.ts";
import type { Worktree } from "@shigomori/contracts/schemas";
import { setCommitDraft, useCommitDraft } from "@/store/commitDraft";
import type { WorktreeRef } from "@/store/worktreeState";
import { BranchBar } from "./BranchBar";
import {
  type CommitDraft,
  CommitComposerView,
} from "@shigomori/ui/views/diff/CommitComposerView.tsx";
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
      git={{ tab: "changes" }}
      footer={
        <ChangesFooterView
          branchBar={<BranchBar worktree={worktree} />}
          lastCommit={lastCommit && <LastCommitStripView {...lastCommit} />}
          composer={composer && <CommitComposer {...composer} />}
          readOnlyNote={
            controls.readOnly ? peerReadOnlyNote(deviceLabel) : null
          }
        />
      }
    />
  );
}

// Subscribes to the commit draft locally so typing in the message box does not
// re-render the diff pane or file index on every keystroke.
function CommitComposer({
  draftRef,
  onCommit,
  ...props
}: Omit<
  ComponentProps<typeof CommitComposerView>,
  "draft" | "onDraftChange" | "onCommit"
> & {
  draftRef: WorktreeRef;
  onCommit: (draft: CommitDraft) => void;
}) {
  const draft = useCommitDraft(draftRef);
  return (
    <CommitComposerView
      {...props}
      draft={draft}
      onDraftChange={(next) => setCommitDraft(draftRef, next)}
      onCommit={() => onCommit(draft)}
    />
  );
}
