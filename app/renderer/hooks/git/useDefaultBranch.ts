import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";

export function useDefaultBranch(projectId: string) {
  const { api, keys } = useHostScope();
  return useQuery<string>({
    queryKey: keys.defaultBranch(projectId),
    queryFn: api.query(api.projects.defaultBranch({ projectId })),
    meta: { errorTitle: "Couldn't resolve the default branch" },
  });
}
