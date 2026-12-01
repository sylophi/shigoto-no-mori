import type { ReactNode } from "react";
import { ArrowUp } from "lucide-react";
import { BranchBarView } from "../views/diff/BranchBarView.tsx";
import {
  BranchComboboxView,
  INLINE_BRANCH_PICKER,
} from "../views/shared/BranchComboboxView.tsx";
import { defaultBinding } from "../lib/keymap.ts";
import { CommitDetailsView } from "../views/diff/CommitDetailsView.tsx";
import { DiscardConfirmView } from "../views/diff/DiffFileIndexView.tsx";
import {
  DiffFilesSheetView,
  DiffHeaderView,
  DiffPaneView,
} from "../views/diff/DiffPageView.tsx";
import {
  BranchDiffSubtitleView,
  CommitBylineView,
  PullRequestDiffSubtitleView,
  PullRequestDiffTitleView,
} from "../views/diff/DiffTitlesView.tsx";
import { HunkBarView } from "../views/diff/HunkBarView.tsx";
import { MediaDiffView } from "../views/diff/MediaDiffView.tsx";
import {
  ChangesFooterView,
  CleanTreeMessageView,
} from "../views/diff/WorktreeDiffView.tsx";
import { ModalBox } from "../primitives/modal-shell.tsx";
import { SyncActionButtonView } from "../views/worktreeDetail/SyncActionButtonView.tsx";
import { peerReadOnlyNote } from "../lib/commandAccessCopy.ts";
import { createFakeChanges } from "../fixtures/changesFixtures.ts";
import { COMMIT_AUTHOR, LOCAL_DEVICE_ID } from "../fixtures/fixtures.ts";
import { ScenePart } from "./frame.tsx";
import { noop, projectNamed, worktreeNamed } from "./world.ts";

const SM = projectNamed(LOCAL_DEVICE_ID, "shigoto-no-mori");
const HUM = worktreeNamed(SM, "happy-hummingbird");
const CHANGES = createFakeChanges(() => ({ ...HUM }));
const PICKED = CHANGES.status(HUM.id)[0];
const PICKED_CHANGES = PICKED ? CHANGES.hunks(HUM.id, PICKED.path).changes : [];

const HUNKS = {
  changes: PICKED_CHANGES,
  picked: PICKED_CHANGES,
  onSetTicked: noop,
  onDiscard: noop,
};

const find = {
  open: false,
  keys: defaultBinding("find").label,
  onToggle: noop,
};

function pageHeader(
  title: ReactNode,
  subtitle: ReactNode,
  extra?: {
    details?: ReactNode;
    subtitleEnd?: ReactNode;
  },
) {
  return (
    <DiffHeaderView
      title={title}
      subtitle={subtitle}
      subtitleEnd={extra?.subtitleEnd}
      files={null}
      find={find}
      wrapLines={false}
      onToggleWrap={noop}
      diffStyle="unified"
      onDiffStyle={noop}
      details={extra?.details}
    />
  );
}

const branchBar = (
  <BranchBarView
    branch={HUM.branch}
    detached={false}
    rebasing={false}
    syncPill={
      <SyncActionButtonView
        tone="emerald"
        icon={ArrowUp}
        label="Push 2"
        pending={false}
        onClick={noop}
      />
    }
  />
);

export function DiffPartsScene() {
  const group = HUNKS.changes[0];
  return (
    <div className="grid h-full grid-cols-2 gap-6 overflow-hidden bg-background p-6 text-foreground">
      <div className="flex flex-col gap-5">
        <ScenePart label="Titles">
          {pageHeader(
            <PullRequestDiffTitleView
              title="Aggregate worktrees across devices"
              number={148}
            />,
            <PullRequestDiffSubtitleView
              changedFiles={12}
              baseRefName="main"
              additions={340}
              deletions={96}
            />,
          )}
          {pageHeader(
            "All branch changes",
            <BranchDiffSubtitleView commits={4} more={false} />,
            {
              subtitleEnd: (
                <BranchComboboxView
                  branches={undefined}
                  fetching={false}
                  value="origin/main"
                  onChange={noop}
                  className={INLINE_BRANCH_PICKER}
                />
              ),
            },
          )}
          {pageHeader(
            "Commit",
            <CommitBylineView
              commit={undefined}
              author={COMMIT_AUTHOR}
              hash="5eed5ab"
            />,
          )}
        </ScenePart>
        <ScenePart label="A commit only the upstream has">
          <CommitDetailsView
            hash="a41c9e2"
            description={undefined}
            onlyOn="origin/happy-hummingbird"
            busy={false}
            canAmend={false}
            onAmend={noop}
            canReword={false}
            onReword={noop}
            canSquash={false}
            onSquash={noop}
            undoCount={null}
            onUndo={noop}
            canRevert={false}
            onRevert={noop}
            pickTargets={[]}
            onPick={noop}
            canCommand={false}
            onNewWorktree={noop}
            onHardReset={noop}
            dialog={null}
          />
        </ScenePart>
        {group && (
          <ScenePart label="A hunk's bar">
            <HunkBarView
              group={{ changes: [group], ticked: "partial" }}
              controls={HUNKS}
              busy={false}
            />
          </ScenePart>
        )}
        <ScenePart label="A discard's dialog">
          <ModalBox className="max-w-md">
            <DiscardConfirmView
              label="Discard the 2 unticked files?"
              busy={false}
              onCancel={noop}
              onConfirm={noop}
            />
          </ModalBox>
        </ScenePart>
        <ScenePart label="A detached HEAD">
          <BranchBarView
            branch="5eed5ab"
            detached
            rebasing={false}
            syncPill={null}
          />
        </ScenePart>
      </div>
      <div className="flex flex-col gap-5">
        <ScenePart label="A clean tree">
          <div className="flex h-40 flex-col">
            <DiffPaneView
              state="empty"
              message={
                <CleanTreeMessageView
                  owed="2 commits not pushed yet."
                  shortcut={{
                    keys: defaultBinding("commit").label,
                    does: "to push",
                  }}
                />
              }
              virtualizer={null}
            >
              {null}
            </DiffPaneView>
          </div>
        </ScenePart>
        <ScenePart label="Computing">
          <div className="flex h-24 flex-col">
            <DiffPaneView state="loading" message={null} virtualizer={null}>
              {null}
            </DiffPaneView>
          </div>
        </ScenePart>
        <ScenePart label="Failed">
          <div className="flex h-24 flex-col">
            <DiffPaneView state="error" message={null} virtualizer={null}>
              {null}
            </DiffPaneView>
          </div>
        </ScenePart>
        <ScenePart label="A pull request's image, its commits not fetched">
          <MediaDiffView unnamed={{ onRetry: noop, retrying: false }} />
        </ScenePart>
        <ScenePart label="A peer's foot">
          <ChangesFooterView
            branchBar={branchBar}
            lastCommit={null}
            composer={null}
            readOnlyNote={peerReadOnlyNote("MacBook")}
          />
        </ScenePart>
        <DiffFilesSheetView
          open={false}
          onOpenChange={noop}
          title="Changed files"
        >
          {null}
        </DiffFilesSheetView>
      </div>
    </div>
  );
}
