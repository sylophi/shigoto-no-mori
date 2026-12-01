// The device refuses any host but the project's remotes'.
import { useQueryClient } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";

export function useRemoteImage(
  projectId: string,
): (url: string) => Promise<string> {
  const queryClient = useQueryClient();
  const { api, keys } = useHostScope();
  return (url) => {
    const queryKey = keys.remoteImage(projectId, url);
    // One that failed stays blank while the cache keeps it, rather than
    // asked again at every render.
    const last = queryClient.getQueryState(queryKey);
    if (last?.status === "error") return Promise.reject(last.error);
    return queryClient.fetchQuery({
      queryKey,
      queryFn: ({ signal }) =>
        api.run(api.projects.remoteImage({ projectId, url }), { signal }),
      staleTime: Infinity,
      retry: false,
      // So one asked for offline isn't kept as unreadable.
      networkMode: "online",
      meta: { silentError: true },
    });
  };
}
