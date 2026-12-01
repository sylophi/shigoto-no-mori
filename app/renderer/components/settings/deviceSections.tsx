import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { DeviceFormState } from "@shigomori/ui/lib/settingsForm.ts";
import { DeviceTogglesView } from "@shigomori/ui/views/settings/PeerDeviceSettingsView.tsx";
import { AgentsSection } from "./AgentsSection";
import { CliSection } from "./CliSection";
import { DangerZone } from "./DangerZone";
import { DataLocationSection } from "./DataLocationSection";
import { DoctorSection } from "./DoctorSection";
import { IntegrationToggles, WorktreeToggles } from "./DeviceSettingsSections";
import type { HostSections } from "./SettingsPanel";

// The danger zone is for whoever sits at the machine, so only this one's
// General has it.
export function deviceSections({
  form,
  setForm,
  version,
  commands,
  readOnly = false,
  note = null,
  saveError = null,
  dangerZone = false,
}: {
  form: DeviceFormState;
  setForm: Dispatch<SetStateAction<DeviceFormState>>;
  version: ReactNode;
  commands: boolean;
  readOnly?: boolean;
  note?: ReactNode;
  saveError?: ReactNode;
  dangerZone?: boolean;
}): HostSections {
  const toggles = (children: ReactNode) => (
    <DeviceTogglesView readOnly={readOnly} note={note} saveError={saveError}>
      {children}
    </DeviceTogglesView>
  );
  return {
    general: (
      <>
        {version}
        {commands ? (
          <>
            <DoctorSection />
            <CliSection />
            <DataLocationSection />
          </>
        ) : (
          note
        )}
        {dangerZone && <DangerZone />}
      </>
    ),
    worktrees: toggles(<WorktreeToggles form={form} setForm={setForm} />),
    integrations: (
      <>
        {toggles(<IntegrationToggles form={form} setForm={setForm} />)}
        {commands && <AgentsSection />}
      </>
    ),
  };
}
