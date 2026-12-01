import { WORKTREES_DIR } from "@shigomori/contracts/git/worktreeLayout";
import { ensureTrailingSep } from "@shigomori/contracts/projectPaths";
import { shownPath } from "@shigomori/ui/lib/devicePaths.ts";
import { FirstRunView } from "@shigomori/ui/views/FirstRunView.tsx";
import { useOverlays } from "@/hooks/ui/useOverlays";
import { useKeymap } from "@/hooks/ui/useKeymap";
import { useProjects } from "@/hooks/projects/useProjects";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";
import { ProjectGrid } from "./home/ProjectGrid";

// No worktree opens on its own, since the sidebar would follow it into its
// project and skip the list of projects.
export function EmptyState() {
  const { data: projects = [], isLoading: projectsLoading } = useProjects();
  const { openAddProject } = useOverlays();
  const keys = useKeymap().get("addProject");
  const { data: runtime } = useRuntimeInfo();

  if (projectsLoading) return null;
  if (projects.length === 0) {
    // Named once known: the data dir differs by build and can be moved.
    return (
      <FirstRunView
        worktreesDir={
          runtime
            ? shownPath(
                `${ensureTrailingSep(runtime.dataDir)}${WORKTREES_DIR}/`,
                runtime.homedir,
              )
            : null
        }
        addKeys={keys?.label ?? null}
        onAdd={() => openAddProject()}
      />
    );
  }
  return <ProjectGrid />;
}
