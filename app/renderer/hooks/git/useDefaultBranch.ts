import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function useDefaultBranch(projectId: string) {
  return useQuery({
    ...hostRead(useHostScope(), "projects", "defaultBranch", { projectId }),
    meta: { errorTitle: "Couldn't resolve the default branch" },
  });
}
