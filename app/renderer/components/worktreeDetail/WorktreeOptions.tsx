import type { ReactNode } from "react";
import {
  useSetAutoPull,
  useSetShelved,
} from "@/hooks/worktrees/useWorktreeMutations";
import {
  canSetAutoPull,
  isManagedWorktree,
  type Worktree,
} from "@shigomori/contracts/schemas";
import { WorktreeOptionsView } from "@shigomori/ui/views/worktreeDetail/WorktreeOptionsView.tsx";

export function WorktreeOptions({
  worktree,
  busy,
  children,
}: {
  worktree: Worktree;
  busy: boolean;
  children?: ReactNode;
}) {
  return (
    <WorktreeOptionsView {...useWorktreeSwitches(worktree, busy)}>
      {children}
    </WorktreeOptionsView>
  );
}

export function useWorktreeSwitches(worktree: Worktree, busy: boolean) {
  const setAutoPull = useSetAutoPull();
  const setShelved = useSetShelved();
  const target = { projectId: worktree.projectId, worktreeId: worktree.id };
  const can = canSetAutoPull(worktree);
  return {
    autoPull: {
      checked: worktree.autoPull,
      can,
      disabled: !can || busy || setAutoPull.isPending,
      onChange: (autoPull: boolean) =>
        setAutoPull.mutate({ ...target, autoPull }),
    },
    shelve: isManagedWorktree(worktree)
      ? {
          checked: worktree.shelved,
          disabled: busy || setShelved.isPending,
          onChange: (shelved: boolean) =>
            setShelved.mutate({ ...target, shelved }),
        }
      : undefined,
  };
}
