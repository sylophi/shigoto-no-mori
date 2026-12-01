// The device refuses any host but the project's remotes'.
import { useQueryClient } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function useRemoteImage(
  projectId: string,
): (url: string) => Promise<string> {
  const queryClient = useQueryClient();
  const scope = useHostScope();
  return (url) => {
    const image = hostRead(scope, "projects", "remoteImage", {
      projectId,
      url,
    });
    // One that failed stays blank while the cache keeps it, rather than
    // asked again at every render.
    const last = queryClient.getQueryState(image.queryKey);
    if (last?.status === "error") return Promise.reject(last.error);
    return queryClient.fetchQuery({
      ...image,
      staleTime: Infinity,
      retry: false,
      // So one asked for offline isn't kept as unreadable.
      networkMode: "online",
      meta: { silentError: true },
    });
  };
}
