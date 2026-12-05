import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function useWorktreeIgnoredPaths(
  projectId: string,
  worktreeId: string,
  // The walk covers the whole checkout, over the device link on a peer.
  { enabled }: { enabled: boolean },
) {
  return useQuery({
    ...hostRead(useHostScope(), "sync", "ignoredPaths", {
      projectId,
      worktreeId,
    }),
    enabled,
    // The dialog's two steps share the answer, which crosses the device link.
    staleTime: 15_000,
    meta: { silentError: true },
  });
}
