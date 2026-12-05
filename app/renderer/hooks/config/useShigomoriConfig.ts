import { shigomoriContract } from "@shigomori/contracts/modules/shigomori";
import type { Project } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostView, useHostView } from "@/hooks/remote/useHostView";
import { useViews, viewsOf } from "@/lib/runtime/viewHooks";

export function useShigomoriConfig(projectId: string | null) {
  return useHostView(
    shigomoriContract,
    "watch",
    projectId === null ? null : { projectId },
    "Couldn't load the project's config",
  );
}

export const projectConfigKey = (deviceId: string, projectId: string) =>
  `${deviceId}\n${projectId}`;

// Quiet: an unreadable project.json would otherwise toast once per project.
// The Configure page reports it when opened.
export const someProjectConfigsAtom = viewsOf((key) => {
  const [deviceId = "", projectId = ""] = key.split("\n");
  return hostView(deviceId, shigomoriContract, "watch", { projectId });
});

export function useAllProjectShigomoriConfigs(projects: readonly Project[]) {
  const { deviceId, hasHost } = useHostScope();
  return useViews(
    someProjectConfigsAtom,
    projects.map((project) =>
      hasHost && project.pathExists !== false
        ? projectConfigKey(deviceId, project.id)
        : null,
    ),
  );
}
