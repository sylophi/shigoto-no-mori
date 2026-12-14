import { useQueryClient } from "@tanstack/react-query";
import type { Worktree } from "@shigomori/contracts/schemas";
import { hostScopeOf } from "@/hooks/remote/useHostScope";
import { worktreePortsView } from "@/hooks/ports/useWorktreePorts";
import { hostView } from "@/hooks/remote/useHostView";
import { packageScriptsContract } from "@shigomori/contracts/modules/packageScripts";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import { useRegistry } from "@/lib/runtime/viewHooks";
import { useApi } from "@/lib/runtime/pageApi";
import { worktreePullRequestQueryOptions } from "./useWorktreePullRequest";

// A view keeps streaming for its idle minute after the brief mount here,
// which is what the page then finds.
export function useWarmWorktreePage() {
  const page = useApi();
  const registry = useRegistry();
  const queryClient = useQueryClient();
  return (deviceId: string | undefined, worktree: Worktree) => {
    const on = deviceId ?? page.deviceId;
    const scope = hostScopeOf(page, registry, on);
    if (!scope?.hasHost) return;
    const { projectId, id: worktreeId } = worktree;
    registry.mount(
      hostView(on, worktreesContract, "watchBranchHistory", {
        projectId,
        worktreeId,
      }),
    )();
    registry.mount(worktreePortsView(on, worktree))();
    registry.mount(
      hostView(on, packageScriptsContract, "watch", { projectId, worktreeId }),
    )();
    if (!worktree.isPrimary && !worktree.detached && worktree.branch) {
      void queryClient.prefetchQuery(
        worktreePullRequestQueryOptions(scope, projectId, worktree.branch),
      );
    }
  };
}
