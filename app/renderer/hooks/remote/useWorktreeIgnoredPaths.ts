import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

// Read once: the dialog's two steps share the answer, and it crosses the
// device link.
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
    staleTime: Infinity,
    meta: { silentError: true },
  });
}
