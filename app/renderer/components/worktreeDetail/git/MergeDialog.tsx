import { useState } from "react";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { BranchCombobox } from "@/components/shared/BranchCombobox";
import {
  useMergeBranch,
  useMergePreview,
  useWorktreeOperation,
} from "@/hooks/worktrees/useGitHistory";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import {
  baseRefOf,
  type IntegrateMethod,
  type Worktree,
} from "@shigomori/contracts/schemas";
import { MergeDialogView } from "@shigomori/ui/views/worktreeDetail/git/MergeDialogView.tsx";

// The merge dialog (MergeDialogView): the preview of the move, and the
// move.
export function MergeDialog({
  worktree,
  onClose,
}: {
  worktree: Worktree;
  onClose: () => void;
}) {
  const nav = useWorktreeNav();
  const { projectId, id: worktreeId, branch } = worktree;
  const baseRef = baseRefOf(worktree);
  const [ref, setRef] = useState(
    baseRef !== undefined && !worktree.isPrimary ? baseRef : "",
  );
  const [picked, setPicked] = useState<IntegrateMethod | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const preview = useMergePreview(worktree, ref);
  const { data: operation } = useWorktreeOperation(worktree);
  const merge = useMergeBranch();
  const data = preview.data;
  // Until one is picked: a fast-forward where the branch has nothing of
  // its own, a merge otherwise.
  const method = picked ?? (data?.own === 0 ? "fastForward" : "merge");
  const squashMessage = message ?? data?.incomingSubject ?? "";
  const blocked =
    operation?.operation != null
      ? `Finish or abort the ${operation.operation} first.`
      : worktree.changedCount === null
        ? "Couldn't read your changes."
        : worktree.changedCount > 0
          ? "Commit or stash your changes first."
          : null;
  const ready =
    data !== undefined &&
    data.incoming > 0 &&
    !(method === "fastForward" && data.own > 0) &&
    !(method === "squash" && squashMessage.trim() === "") &&
    blocked === null &&
    !merge.isPending;

  const submit = () => {
    if (!ready) return;
    merge.mutate(
      {
        projectId,
        worktreeId,
        ref,
        method,
        message: method === "squash" ? squashMessage.trim() : undefined,
      },
      {
        onSuccess: ({ worktree: after, stopped }) => {
          onClose();
          if (stopped) {
            nav.toDiff(projectId, worktreeId, { replace: true });
            return;
          }
          const head = after.recentCommits[0]?.hash;
          if (head) nav.toCommit(projectId, worktreeId, head, true);
        },
      },
    );
  };

  return (
    // Held open while the move runs: closed, its stop or its failure
    // would go unsaid.
    <ModalShell
      label={`Merge into ${branch}`}
      onClose={() => {
        if (!merge.isPending) onClose();
      }}
      popoverClassName="max-w-md"
    >
      <MergeDialogView
        branch={branch}
        source={ref}
        from={
          <BranchCombobox
            id="merge-from"
            projectId={projectId}
            value={ref}
            onChange={(next) => {
              setRef(next);
              setMessage(null);
              merge.reset();
            }}
            excludeBranches={[branch]}
            pinnedBranch={baseRef}
          />
        }
        method={method}
        onMethod={(next) => {
          setPicked(next);
          merge.reset();
        }}
        preview={data}
        previewError={preview.error}
        squashMessage={squashMessage}
        onSquashMessage={setMessage}
        mergeError={merge.error?.message}
        blocked={blocked}
        pending={merge.isPending}
        ready={ready}
        onSubmit={submit}
        onCancel={onClose}
      />
    </ModalShell>
  );
}
