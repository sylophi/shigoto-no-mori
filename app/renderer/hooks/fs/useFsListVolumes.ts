import { useQuery } from "@tanstack/react-query";
import type { Volume } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";

// Asked once when it fails: a peer on an older build browses without it.
// Kept a while, since a Windows host probes each drive letter.
export function useFsListVolumes(enabled = true) {
  const { api, keys } = useHostScope();
  return useQuery<readonly Volume[]>({
    queryKey: keys.fsListVolumes(),
    queryFn: ({ signal }) => api.run(api.fs.listVolumes(), { signal }),
    enabled,
    staleTime: 15_000,
    retry: false,
    meta: { silentError: true },
  });
}
