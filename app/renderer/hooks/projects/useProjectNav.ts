import { useNavigate, useParams } from "@tanstack/react-router";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useProjects } from "@/hooks/projects/useProjects";
import type { Project } from "@shigomori/contracts/schemas";
import { PROJECT_ROUTE_PATHS } from "@/lib/routePaths";

// Non-strict: the router types params against one route, and these are
// shared across five.
function useScopedProjectParams() {
  return useParams({ strict: false }) as { projectId: string };
}

// isLoading tells a list still being read from a project missing.
export function useRoutedProject(): {
  project: Project | undefined;
  isLoading: boolean;
} {
  const { projectId } = useScopedProjectParams();
  const { data: projects = [], isLoading } = useProjects();
  return { project: projects.find((p) => p.id === projectId), isLoading };
}

export type ProjectPage = keyof typeof PROJECT_ROUTE_PATHS;

export function useProjectNav() {
  const navigate = useNavigate();
  const { deviceId } = useHostScope();

  return {
    // Cast for the same reason as useWorktreeNav's `goOn`.
    toProjectPage(page: ProjectPage, projectId: string, onDevice = deviceId) {
      void navigate({
        to: PROJECT_ROUTE_PATHS[page],
        params: { deviceId: onDevice, projectId },
      } as never);
    },
  };
}
