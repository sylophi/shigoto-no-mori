import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

// Asked once when it fails: a peer on an older build browses without it.
// Kept a while, since a Windows host probes each drive letter.
export function useFsListVolumes(enabled = true) {
  return useQuery({
    ...hostRead(useHostScope(), "fs", "listVolumes"),
    enabled,
    staleTime: 15_000,
    retry: false,
    meta: { silentError: true },
  });
}
