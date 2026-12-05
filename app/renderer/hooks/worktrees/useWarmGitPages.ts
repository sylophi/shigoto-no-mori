import { useQueryClient } from "@tanstack/react-query";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type { ChangedFile, Worktree } from "@shigomori/contracts/schemas";
import { ticksByHunk } from "@shigomori/ui/views/diff/changesControls.ts";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostView } from "@/hooks/remote/useHostView";
import { commitMessageQueryOptions } from "@/hooks/worktrees/useWorktreeChanges";
import {
  commitDiffQuery,
  fileDiffInput,
  stashDiffQuery,
} from "@/hooks/worktrees/useWorktreeDiff";
import { prefetchAhead } from "@/lib/queryClientOptions";
import { firstValueOf, useRegistry } from "@/lib/runtime/viewHooks";

// A file's views stream on for their idle seconds after the brief mount
// here, and the diffs are kept, which is what the page then finds.
export function useWarmGitPages(worktree: Worktree) {
  const scope = useHostScope();
  const { deviceId, hasHost } = scope;
  const { canCommand } = useCommandAccess();
  const registry = useRegistry();
  const queryClient = useQueryClient();
  const { projectId, id: worktreeId } = worktree;

  const file = (changed: ChangedFile) => {
    if (!hasHost) return;
    registry.mount(
      hostView(
        deviceId,
        worktreesContract,
        "watchFileDiff",
        fileDiffInput(projectId, worktreeId, changed),
      ),
    )();
    if (canCommand && ticksByHunk(changed)) {
      registry.mount(
        hostView(deviceId, worktreesContract, "watchFileHunks", {
          projectId,
          worktreeId,
          path: changed.path,
        }),
      )();
    }
  };

  return {
    file,
    // The changes page opens on the first changed file.
    changes: () => {
      if (!hasHost) return;
      const status = hostView(
        deviceId,
        worktreesContract,
        "watchChangeStatus",
        {
          projectId,
          worktreeId,
        },
      );
      void firstValueOf(registry, status).then((files) => {
        const first = files?.[0];
        if (first) file(first);
      });
    },
    commit: (hash: string) => {
      if (!hasHost) return;
      prefetchAhead(
        queryClient,
        commitDiffQuery(scope, projectId, worktreeId, hash),
      );
      prefetchAhead(
        queryClient,
        commitMessageQueryOptions(scope, projectId, worktreeId, hash),
      );
    },
    stash: (hash: string) => {
      if (!hasHost) return;
      prefetchAhead(
        queryClient,
        stashDiffQuery(scope, projectId, worktreeId, hash),
      );
    },
  };
}
