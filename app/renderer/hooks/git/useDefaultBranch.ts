import { projectsContract } from "@shigomori/contracts/modules/projects";
import { useHostView } from "@/hooks/remote/useHostView";

export function useDefaultBranch(projectId: string) {
  return useHostView(
    projectsContract,
    "watchDefaultBranch",
    { projectId },
    "Couldn't resolve the default branch",
  );
}
