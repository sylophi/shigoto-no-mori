import { LAYOUT_OPTIONS } from "@shigomori/ui/views/worktreeLocation/layoutOptions.ts";
import { useDeviceLayout } from "@/hooks/config/useDeviceLayout";
import { useProjectNav } from "@/hooks/projects/useProjectNav";
import {
  customBaseOf,
  managedDriveBase,
} from "@shigomori/contracts/git/worktreeLayout";
import {
  PROJECT_CONFIG_DEFAULTS,
  type ShigomoriConfig,
} from "@shigomori/contracts/schemas";
import { WorktreeLocationFieldView } from "@shigomori/ui/views/configure/WorktreeLocationFieldView.tsx";

export function WorktreeLocationField({
  projectId,
  projectPath,
  config,
  home,
  blocked,
}: {
  projectId: string;
  projectPath: string;
  config: ShigomoriConfig | null;
  home: string | null;
  // The form has unsaved edits that leaving for the subpage would throw away.
  blocked: boolean;
}) {
  const { toProjectPage } = useProjectNav();
  const device = useDeviceLayout();
  const layout =
    config?.worktreeLayout ?? PROJECT_CONFIG_DEFAULTS.worktreeLayout;
  const option = LAYOUT_OPTIONS.find((o) => o.value === layout);
  const customPath =
    layout === "custom" && device
      ? customBaseOf(config?.customWorktreePath, device.homedir)
      : undefined;
  const drivePath =
    layout === "managed-root" && device
      ? managedDriveBase(projectPath, device)
      : undefined;

  return (
    <WorktreeLocationFieldView
      label={option?.label}
      description={option?.description}
      shownPath={customPath || drivePath}
      home={home}
      blocked={blocked}
      onChange={() => toProjectPage("worktreeLocation", projectId)}
    />
  );
}
