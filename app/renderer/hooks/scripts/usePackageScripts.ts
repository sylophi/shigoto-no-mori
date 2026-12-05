import { packageScriptsContract } from "@shigomori/contracts/modules/packageScripts";
import { useHostView } from "@/hooks/remote/useHostView";

export function usePackageScripts(projectId: string, worktreeId: string) {
  return useHostView(
    packageScriptsContract,
    "watch",
    { projectId, worktreeId },
    "Couldn't read scripts",
  );
}
