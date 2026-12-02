import { queryOptions, useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead, type ReadScope } from "@/lib/queryKeys";

// Shared with the add-project flow's Enter, which asks outside a hook when
// the hint hasn't caught up with the input yet.
export function fsIsGitRepoQueryOptions(path: string, scope: ReadScope) {
  return queryOptions({
    ...hostRead(scope, "fs", "isGitRepo", { path }),
    meta: { silentError: true },
  });
}

export function useFsIsGitRepo(path: string, enabled = true) {
  const scope = useHostScope();
  return useQuery({
    ...fsIsGitRepoQueryOptions(path, scope),
    enabled: enabled && path.length > 0,
  });
}
