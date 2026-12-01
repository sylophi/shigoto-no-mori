import { throughCancel } from "@/lib/queryClientOptions";
import { useQueryClient } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import {
  commitMessageQueryOptions,
  useResetSoft,
} from "@/hooks/worktrees/useWorktreeChanges";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { fillEmptyCommitDraft } from "@/store/commitDraft";
import { pluralize } from "@shigomori/contracts/words";
import { toast, UNDO_TOAST_MS } from "@/lib/toast";
import type { CommitRewrite } from "@shigomori/ui/lib/commitRewrite.ts";
import type { Worktree } from "@shigomori/contracts/schemas";

// Undoing one commit puts its message back in an empty commit box, and
// committing again is the redo. Several commits or a merge can't be made
// again from the box, so those get a Redo toast instead.
export function useUndoCommits(worktree: Worktree) {
  const { mutate: reset, isPending } = useResetSoft();
  const queryClient = useQueryClient();
  const scope = useHostScope();
  const nav = useWorktreeNav();
  const { projectId, id: worktreeId } = worktree;

  const restoreMessage = (hash: string) =>
    void throughCancel(() =>
      queryClient.fetchQuery(
        commitMessageQueryOptions(scope, projectId, worktreeId, hash),
      ),
    ).then(
      (message) =>
        fillEmptyCommitDraft(
          { deviceId: scope.deviceId, projectId, worktreeId },
          message,
        ),
      () => {},
    );

  const undoTo = ({
    target,
    count,
    head,
    merge,
  }: NonNullable<CommitRewrite["undo"]>) => {
    reset(
      { projectId, worktreeId, target, expectHead: head },
      {
        onSuccess: ({ previousHead }) => {
          if (merge) nav.toCommit(projectId, worktreeId, target, true);
          else nav.toDiff(projectId, worktreeId, { replace: true });
          if (!merge && count === 1) {
            restoreMessage(previousHead);
            return;
          }
          toast(
            merge ? "Undid the merge" : `Undid ${pluralize(count, "commit")}`,
            {
              description: merge
                ? "The branch is back as it was before it."
                : "The changes are back in the working tree, staged.",
              duration: UNDO_TOAST_MS,
              action: {
                label: "Redo",
                onClick: () =>
                  reset({
                    projectId,
                    worktreeId,
                    target: previousHead,
                    expectHead: target,
                  }),
              },
            },
          );
        },
      },
    );
  };

  return { undoTo, pending: isPending };
}
