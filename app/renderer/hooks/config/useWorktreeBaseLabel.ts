// Spelled by the same rule the location page and the create itself use.
import type { Project } from "@shigomori/contracts/schemas";
import { worktreeBase } from "@shigomori/contracts/git/worktreeLayout";
import { ensureTrailingSep } from "@shigomori/contracts/projectPaths";
import { useShigomoriConfig } from "@/hooks/config/useShigomoriConfig";
import { useDeviceLayout } from "@/hooks/config/useDeviceLayout";
import { shownPath } from "@shigomori/ui/lib/devicePaths.ts";

export function useWorktreeBaseLabel(
  project: Pick<Project, "id" | "path">,
): string | null {
  const { data: config } = useShigomoriConfig(project.id);
  const device = useDeviceLayout();
  if (!device) return null;
  return shownPath(
    ensureTrailingSep(
      worktreeBase({
        ...device,
        layout: config?.worktreeLayout,
        projectPath: project.path,
        customPath: config?.customWorktreePath,
      }),
    ),
    device.homedir,
  );
}
