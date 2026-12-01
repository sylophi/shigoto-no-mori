import { useGithubCliReadiness } from "@/hooks/githubCli/useGithubCliReadiness";
import { usePortPoolInstalled } from "@/hooks/ports/usePortPoolInstalled";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";
import { useTerrierReadiness } from "@/hooks/terrier/useTerrierReadiness";
import { projectDriveBase } from "@shigomori/contracts/git/worktreeLayout";
import {
  DRIVE_PROJECT_STANDIN,
  IntegrationTogglesView,
  type ToggleProps,
  WorktreeTogglesView,
} from "@shigomori/ui/views/settings/DeviceSettingsSectionsView.tsx";

export function WorktreeToggles(props: ToggleProps) {
  // Spelled by the layout rule for a stand-in project, so it takes the scoped
  // device's flavor name.
  const { data: runtime } = useRuntimeInfo();
  return (
    <WorktreeTogglesView
      {...props}
      driveBase={runtime && projectDriveBase(DRIVE_PROJECT_STANDIN, runtime)}
    />
  );
}

export function IntegrationToggles(props: ToggleProps) {
  const { data: portPoolInstalled = true } = usePortPoolInstalled();
  const { data: terrier } = useTerrierReadiness();
  const { data: gh } = useGithubCliReadiness();
  return (
    <IntegrationTogglesView
      {...props}
      readiness={{
        portPoolInstalled,
        terrierInstalled: terrier?.installed ?? true,
        terrierReadable: terrier?.readable ?? true,
        ghInstalled: gh?.installed ?? true,
        ghAuthed: gh?.authed ?? true,
      }}
    />
  );
}
