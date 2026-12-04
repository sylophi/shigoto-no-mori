import { useState } from "react";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { WorktreeKindIcon } from "@/components/shared/WorktreeKindIcon";
import { useDeleteBranch, useRenameAnyBranch } from "@/hooks/git/useBranches";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { isBranchNotMergedError } from "@shigomori/contracts/errors";
import type { Worktree } from "@shigomori/contracts/schemas";
import {
  BranchDeleteDialogView,
  BranchRowView,
} from "@shigomori/ui/views/manageBranches/BranchRowView.tsx";

export function BranchRow({
  projectId,
  name,
  worktree,
}: {
  projectId: string;
  name: string;
  worktree: Worktree | undefined;
}) {
  const { toWorktree } = useWorktreeNav();
  const rename = useRenameAnyBranch();
  const del = useDeleteBranch();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editing, setEditing] = useState(false);

  // The tip git refused, which the force deletes at. Sticky, so a transient
  // force failure doesn't drop back to the safe stage. Close is ignored
  // mid-delete: the mutation's toast is silenced in favor of the inline
  // banner, so dismissing would swallow the failure.
  const [forceAt, setForceAt] = useState<string | null>(null);
  const closeDelete = () => {
    if (del.isPending) return;
    setConfirmingDelete(false);
    setForceAt(null);
    del.reset();
  };

  const renameTo = (newName: string) =>
    rename.mutate(
      { projectId, oldName: name, newName },
      { onSuccess: () => setEditing(false) },
    );

  return (
    <BranchRowView
      name={name}
      worktree={worktree}
      kindIcon={worktree && <WorktreeKindIcon worktree={worktree} />}
      editing={editing}
      onEditingChange={setEditing}
      renamePending={rename.isPending}
      onRename={renameTo}
      onOpenWorktree={() => worktree && toWorktree(projectId, worktree.id)}
      onDelete={() => setConfirmingDelete(true)}
      deletePending={del.isPending}
      deleteDialog={
        confirmingDelete && (
          <ModalShell
            label="Delete branch"
            onClose={closeDelete}
            popoverClassName="max-w-md"
          >
            <BranchDeleteDialogView
              name={name}
              needsForce={forceAt !== null}
              error={
                del.isError
                  ? {
                      notMerged: isBranchNotMergedError(del.error),
                      message: del.error.message,
                    }
                  : null
              }
              pending={del.isPending}
              onCancel={closeDelete}
              onDelete={() =>
                del.mutate(
                  forceAt === null
                    ? { projectId, name }
                    : { projectId, name, tip: forceAt },
                  {
                    onSuccess: closeDelete,
                    onError: (err) => {
                      if (isBranchNotMergedError(err)) setForceAt(err.tip);
                    },
                  },
                )
              }
            />
          </ModalShell>
        )
      }
    />
  );
}
