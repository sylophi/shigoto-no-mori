// Shared settings apply at once (no Save) and travel between devices, so a
// device that is off takes them up when next online with another.
import type { Project } from "@shigomori/contracts/schemas";
import {
  useProjectSettingsSync,
  useSetProjectSettingsSync,
} from "@/hooks/sharedSettings/useProjectSettingsSync";
import { CreateOnSection } from "./CreateOnSection";
import { LeaveOutSection } from "./LeaveOutSection";
import { SyncSettingsSectionView } from "@shigomori/ui/views/configure/ConfigureProjectView.tsx";

export function ConfigureShared({ project }: { project: Project }) {
  const synced = useProjectSettingsSync(project.identity);
  const setSynced = useSetProjectSettingsSync(project.id);
  return (
    <>
      <SyncSettingsSectionView checked={synced} onCheckedChange={setSynced} />
      <CreateOnSection project={project} />
      <LeaveOutSection project={project} />
    </>
  );
}
