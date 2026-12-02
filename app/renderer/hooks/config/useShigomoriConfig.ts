import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import type { Project, ShigomoriConfig } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import {
  combineFanOut,
  forestRead,
  type HostForestScope,
} from "@/hooks/remote/hostForestScope";
import { hostKey } from "@/lib/queryKeys";

export function shigomoriConfigQueryOptions(
  projectId: string | null,
  scope: HostForestScope,
) {
  const { deviceId, api } = scope;
  return queryOptions<ShigomoriConfig | null>({
    queryKey: hostKey(
      deviceId,
      "shigomori",
      "read",
      projectId === null ? null : { projectId },
    ),
    queryFn: ({ signal }) => {
      if (!projectId || !api) return null;
      return forestRead(deviceId, () =>
        api.run(api.shigomori.read({ projectId }), { signal }),
      );
    },
    enabled: projectId !== null && api !== undefined && deviceId !== "",
    meta: { errorTitle: "Couldn't load the project's config" },
  });
}

export function useShigomoriConfig(projectId: string | null) {
  const scope = useHostScope();
  return useQuery(shigomoriConfigQueryOptions(projectId, scope));
}

// Never refetched on their own: every writer invalidates the shared key,
// and the external-change broadcast covers CLI edits.
export function useAllProjectShigomoriConfigs(projects: readonly Project[]) {
  const scope = useHostScope();
  return useQueries({
    queries: projects.map((project) => ({
      ...shigomoriConfigQueryOptions(project.id, scope),
      enabled: project.pathExists !== false,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnMount: false,
      // An unreadable project.json would otherwise toast once per project.
      // The Configure page reports it when opened.
      meta: { silentError: true },
    })),
    combine: combineFanOut,
  });
}
