import { useEffect, useEffectEvent, useState } from "react";
import { inboxShowing } from "@/components/sidebar/inbox/inboxOrder";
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
  // The list as it last held this worktree.
  const [held, setHeld] = useState(worktrees);
  if (worktree && held !== worktrees) setHeld(worktrees);

  // The sibling above, so the eye stays in place. The inbox has its own order
  // and leaves the primary out.
  const leave = useEffectEvent(() => {
    const at = held.findIndex((w) => w.id === worktreeId);
    const here = (w: { id: string }) =>
      worktrees.some((now) => now.id === w.id);
    const next = inboxShowing()
      ? undefined
      : (held.slice(0, Math.max(at, 0)).findLast(here) ??
        held.slice(at + 1).find(here));
    if (next) nav.toWorktree(projectId, next.id, true);
    else nav.toFallback([worktreeId], true);
  });

  // A worktree that drops out of the host's list takes its page with it,
  // whoever removed it: this is the one place a delete navigates from, so it
  // doesn't depend on anything the removal unmounts. A page that opened on a
  // missing worktree stays.
  useEffect(() => {
    if (renaming) return;
    if (missing.deleted && !missing.isPending && !missing.isError) leave();
  }, [missing.deleted, missing.isPending, missing.isError, renaming]);

  useEffect(() => {
    // Local only: refreshProject is a mutating invoke an ungranted peer would
    // refuse.
    if (remote) return;
    void api.run(api.git.refreshProject({ projectId }));
  }, [projectId, worktreeId, remote, api]);

  if (!worktree || !project) {
    // On a cold cache absence doesn't mean missing.
    if (missing.isPending || projectsPending) return null;
    // On its way to the renamed row's page, or off a removed one's.
    if (renaming || missing.deleted) return null;
    // The worktrees query is silent on error (the sidebar owns that message),
    // so without this a failed listing would read as a deleted worktree.
    if (missing.isError) {
      return <WorktreeUnavailableView onRetry={() => void missing.refetch()} />;
    }
    return <WorktreeUnavailableView />;
  }

  return <WorktreeDetailInner worktree={worktree} project={project} />;
}
