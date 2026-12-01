import { useQuery } from "@tanstack/react-query";
import type { SyncIgnoredPathsResult } from "@shigomori/contracts/modules/sync";
import { useHostScope } from "@/hooks/remote/useHostScope";

// Read once: the dialog's two steps share the answer, and it crosses the
// device link.
export function useWorktreeIgnoredPaths(
  projectId: string,
  worktreeId: string,
  // The walk covers the whole checkout, over the device link on a peer.
  { enabled }: { enabled: boolean },
) {
  const { api, keys } = useHostScope();
  return useQuery<SyncIgnoredPathsResult>({
    queryKey: keys.worktreeIgnored(projectId, worktreeId),
    queryFn: ({ signal }) =>
      api.run(api.sync.ignoredPaths({ projectId, worktreeId }), { signal }),
    enabled,
    staleTime: Infinity,
    meta: { silentError: true },
  });
}
