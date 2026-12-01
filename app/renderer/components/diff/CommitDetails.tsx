import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useIsTruncated } from "@shigomori/ui/hooks/useIsTruncated.ts";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { commitMessageQueryOptions } from "@/hooks/worktrees/useWorktreeChanges";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import type { CommitRewrite } from "@shigomori/ui/lib/commitRewrite.ts";
import type { CommitSummary, Worktree } from "@shigomori/contracts/schemas";
import { useCommitActions } from "@/components/worktreeDetail/git/useCommitActions";
import {
  CommitDescriptionView,
  CommitDetailsView,
} from "@shigomori/ui/views/diff/CommitDetailsView.tsx";

export function CommitDetails({
  worktree,
  commit,
  index,
  rewrite,
  onlyOn,
}: {
  worktree: Worktree;
  commit: CommitSummary;
  // Where it sits on HEAD's line, newest first.
  index: number;
  rewrite: CommitRewrite;
  onlyOn?: string;
}) {
  const nav = useWorktreeNav();
  const scope = useHostScope();
  const { data: message } = useQuery(
    commitMessageQueryOptions(
      scope,
      worktree.projectId,
      worktree.id,
      commit.hash,
    ),
  );
  // A rewrite gives this commit a new hash at the same place on the line,
  // so the page follows it there, or to the head past the row's reach.
  const actions = useCommitActions(worktree, (rewritten) => {
    const next =
      rewritten.recentCommits[index]?.hash ?? rewritten.recentCommits[0]?.hash;
    if (next) nav.toCommit(worktree.projectId, worktree.id, next, true);
  });
  const { canAmend, undo, reword, squash } = rewrite;
  const busy = actions.pending;

  return (
    <CommitDetailsView
      hash={commit.hash}
      description={
        message?.description && (
          <CommitDescription
            key={commit.hash}
            description={message.description}
          />
        )
      }
      onlyOn={onlyOn}
      busy={busy}
      canAmend={canAmend}
      onAmend={() =>
        nav.toDiff(worktree.projectId, worktree.id, { amend: true })
      }
      canReword={reword !== null}
      onReword={() => reword && actions.reword(commit, reword.head)}
      canSquash={squash !== null}
      onSquash={() => squash && actions.squash(commit, squash.head)}
      undoCount={undo?.count ?? null}
      onUndo={() => undo && actions.undoTo(undo)}
      canRevert={actions.canRevert}
      onRevert={() => actions.revert(commit)}
      pickTargets={actions.pickTargets}
      onPick={(id) => {
        const target = actions.pickTargets.find((t) => t.id === id);
        if (target) actions.cherryPickInto(target, commit);
      }}
      canCommand={actions.canCommand}
      onNewWorktree={() => actions.newWorktreeFrom(commit)}
      onHardReset={() => actions.hardResetTo(commit)}
      dialog={actions.dialog}
    />
  );
}

function CommitDescription({ description }: { description: string }) {
  const [expanded, setExpanded] = useState(false);
  const [ref, truncated] = useIsTruncated<HTMLParagraphElement>(description);
  return (
    <CommitDescriptionView
      description={description}
      expanded={expanded}
      onToggle={() => {
        if (expanded && ref.current) ref.current.scrollTop = 0;
        setExpanded(!expanded);
      }}
      truncated={truncated}
      bodyRef={ref}
    />
  );
}
