import { useEffect } from "react";
import { useProjects } from "@/hooks/projects/useProjects";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useRenamingWorktree } from "@/hooks/worktrees/useWorktreeMutations";
import { useRouteWorktree } from "@/hooks/worktrees/useRouteWorktree";
import { WorktreeDetailInner } from "./WorktreeDetailInner";
import { WorktreeUnavailableView } from "@shigomori/ui/views/worktreeDetail/WorktreeDetailView.tsx";
import { useApi } from "@/lib/runtime/pageApi";

export function WorktreeDetail() {
  const api = useApi();
  const { projectId, worktreeId, worktree, worktrees, nav, missing } =
    useRouteWorktree();
  const { remote, deviceId } = useHostScope();
  const { data: projects = [], isPending: projectsPending } = useProjects();
  const project = projects.find((p) => p.id === projectId);
  const renaming = useRenamingWorktree(deviceId, worktreeId);

  // A vanished worktree leaves the page like its own delete does. A page that
  // opened on a missing worktree stays, and a delete that already moved on is
  // left alone.
  useEffect(() => {
    if (renaming) return;
    if (missing.deleted && !missing.isPending && !missing.isError) {
      nav.toFallback([worktreeId], true);
    }
  }, [
    missing.deleted,
    missing.isPending,
    missing.isError,
    worktreeId,
    renaming,
    nav,
  ]);

  useEffect(() => {
    // Local only: refreshProject is a mutating invoke an ungranted peer would
    // refuse.
    if (remote) return;
    void api.run(api.git.refreshProject({ projectId }));
  }, [projectId, worktreeId, remote, api]);

  if (!worktree || !project) {
    // On a cold cache absence doesn't mean missing.
    if (missing.isPending || projectsPending) return null;
    if (renaming) return null;
    // The worktrees query is silent on error (the sidebar owns that message),
    // so without this a failed listing would read as a deleted worktree.
    if (missing.isError) {
      return <WorktreeUnavailableView onRetry={() => void missing.refetch()} />;
    }
    return <WorktreeUnavailableView />;
  }

  return (
    <WorktreeDetailInner
      worktree={worktree}
      project={project}
      siblings={worktrees}
    />
  );
}
