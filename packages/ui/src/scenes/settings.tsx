import { isMac } from "../lib/platform.ts";
import { SidebarTakeoverView } from "../views/sidebar/SidebarTakeoverView.tsx";
import { ModalBox } from "../primitives/modal-shell.tsx";
import { AgentsSectionView } from "../views/settings/AgentsSectionView.tsx";
import { ChangelogDialogView } from "../views/settings/ChangelogDialogView.tsx";
import { PeerReadErrorView } from "../views/settings/PeerReadErrorView.tsx";
import {
  IntegrationTogglesView,
  WorktreeTogglesView,
} from "../views/settings/DeviceSettingsSectionsView.tsx";
import { DoctorDialogView } from "../views/settings/DoctorDialogView.tsx";
import { DoctorSectionView } from "../views/settings/DoctorSectionView.tsx";
import { LaunchToolsPanelView } from "../views/settings/LaunchToolsPanelView.tsx";
import {
  PeerOfflineNoteView,
  PeerReadOnlyNoteView,
  PeerSettingsLoadingView,
  DeviceTogglesView,
  PeerVersionLineView,
} from "../views/settings/PeerDeviceSettingsView.tsx";
import {
  ClientVersionSectionView,
  NoDevicesView,
} from "../views/settings/SettingsFormView.tsx";
import {
  SettingsSectionChipsView,
  SettingsSidebarNavView,
} from "../views/settings/SettingsNavView.tsx";
import {
  ACCOUNT_SECTION,
  GENERAL_TAB,
  settingsPanelId,
  settingsSections,
  TIDY_SECTION,
} from "../views/settings/settingsSections.ts";
import {
  SettingsLoadingView,
  SettingsSkeletonView,
} from "../views/settings/SettingsSkeletonView.tsx";
import { UpdaterStatusLineView } from "../views/settings/UpdaterStatusLineView.tsx";
import { RestartToUpdateButtonView } from "../views/settings/VersionSectionView.tsx";
import { fromDeviceConfig } from "../lib/settingsForm.ts";
import { keymapGroups, resolveKeymap } from "../lib/keymap.ts";
import { KeyboardSectionView } from "../views/settings/KeyboardSectionView.tsx";
import {
  fakeGlobalConfig,
  fakeReleases,
  MACBOOK_ID,
} from "../fixtures/fixtures.ts";
import {
  FAKE_DETECTED,
  FAKE_DOCTOR_REPORT,
  fakeAgentHarnesses,
} from "../fixtures/settingsFixtures.ts";
import { ScenePart } from "./frame.tsx";
import { SceneSidebar } from "./sidebar.tsx";
import { deviceById, noop } from "./world.ts";

const HOME = "/Users/rin";
const VERSION = "3.0.3";
const COMMIT = "fake-host";

const DEVICE_FORM = fromDeviceConfig(fakeGlobalConfig);
const setForm = noop;
const SECTIONS = settingsSections(true, true, true);
const STAGED = {
  kind: "ready",
  version: "3.1.0",
  releaseDate: null,
} as const;

export function settingsSidebar(activeId: string) {
  return (
    <SceneSidebar
      view="inbox"
      takeover={
        <SidebarTakeoverView back={{ label: "Back", onClick: noop }}>
          <SettingsSidebarNavView
            sections={SECTIONS}
            activeId={activeId}
            controls={(id) => settingsPanelId(id)}
            onSelect={noop}
            account={{
              section: ACCOUNT_SECTION,
              active: false,
              onSelect: noop,
            }}
            tidy={{ section: TIDY_SECTION, active: false, onSelect: noop }}
          />
        </SidebarTakeoverView>
      }
    />
  );
}

export function SettingsPartsScene() {
  const macbook = deviceById(MACBOOK_ID);
  return (
    <div className="grid h-full grid-cols-2 gap-8 overflow-hidden bg-background p-6 text-foreground">
      <div className="flex min-w-0 flex-col gap-8">
        <ScenePart label="Launch tools" gap={3}>
          <LaunchToolsPanelView
            form={DEVICE_FORM}
            setForm={setForm}
            detected={FAKE_DETECTED}
          />
        </ScenePart>
        <ScenePart label="Agents" gap={3}>
          <AgentsSectionView
            harnesses={fakeAgentHarnesses(HOME)}
            home={HOME}
            busy={false}
            onSetHooks={noop}
          />
        </ScenePart>
      </div>
      <div className="flex min-w-0 flex-col gap-8">
        <ScenePart label="Worktrees and integrations, a peer read-only" gap={3}>
          <DeviceTogglesView
            readOnly
            note={<PeerReadOnlyNoteView label={macbook.label} />}
            saveError={null}
          >
            <WorktreeTogglesView
              form={DEVICE_FORM}
              setForm={setForm}
              driveBase="/Volumes/<drive>/.sm/wt/<project>"
            />
          </DeviceTogglesView>
          <IntegrationTogglesView
            form={DEVICE_FORM}
            setForm={setForm}
            readiness={{
              portPoolInstalled: false,
              terrierInstalled: true,
              terrierReadable: false,
              ghInstalled: true,
              ghAuthed: false,
            }}
          />
        </ScenePart>
        <ScenePart label="A peer's General section" gap={3}>
          <PeerOfflineNoteView label="Mini" dialing={false} outdated={null} />
          <PeerOfflineNoteView label={macbook.label} dialing outdated={null} />
          <PeerSettingsLoadingView />
          <PeerVersionLineView appVersion="" />
          <PeerReadErrorView
            what="the CLI install"
            device={macbook.label}
            message="the device closed the connection"
            heading="Command line tool"
          />
          <PeerReadErrorView
            what="the agent hooks"
            device={macbook.label}
            message="the device closed the connection"
            heading="Coding agents"
          />
          <NoDevicesView />
          <ClientVersionSectionView
            version={VERSION}
            commit={COMMIT}
            onOpenChangelog={noop}
            changelog={null}
          />
          <UpdaterStatusLineView state={{ kind: "checking" }} />
        </ScenePart>
        <ScenePart label="Phone" gap={3}>
          <SettingsSectionChipsView
            sections={SECTIONS}
            activeId={GENERAL_TAB}
            controls={(id) => settingsPanelId(id)}
            onSelect={noop}
          />
          <div className="h-64 overflow-hidden rounded-lg border border-border">
            <SettingsLoadingView />
          </div>
          <SettingsSkeletonView />
        </ScenePart>
      </div>
    </div>
  );
}

export function SettingsDialogsScene() {
  return (
    <div className="grid h-full grid-cols-2 items-start gap-6 overflow-hidden bg-background p-6 text-foreground">
      <div className="flex min-w-0 flex-col gap-6">
        <DoctorSectionView
          remote={false}
          report={FAKE_DOCTOR_REPORT}
          checkedAt={Date.now() - 3 * 3_600_000}
          onRun={noop}
          dialog={null}
        />
        <ModalBox className="max-w-2xl">
          <DoctorDialogView
            title="Health check"
            report={FAKE_DOCTOR_REPORT}
            error={null}
            isFetching={false}
            repairing={false}
            repairError={undefined}
            armed={false}
            onRepair={noop}
            onCheckAgain={noop}
            onClose={noop}
          />
        </ModalBox>
      </div>
      <ModalBox className="max-w-2xl">
        <ChangelogDialogView
          releasesPageUrl="https://github.com/sylophi/shigoto-no-mori/releases"
          installed={VERSION}
          staged={{ version: STAGED.version }}
          restartButton={
            <RestartToUpdateButtonView
              version={STAGED.version}
              canCommand
              deviceLabel="MacBook"
              armed={false}
              pending={false}
              restarting={false}
              onClick={noop}
            />
          }
          releases={{
            data: fakeReleases,
            isError: false,
            error: null,
            onRetry: noop,
          }}
          onClose={noop}
        />
      </ModalBox>
    </div>
  );
}

const keymapRows = (stored?: Record<string, string>) =>
  keymapGroups(resolveKeymap(stored, { mac: isMac, desktop: true }));

function keyboard(
  stored: Record<string, string> | undefined,
  recording: string | null,
  refused: { id: string; message: string } | null,
) {
  return (
    <KeyboardSectionView
      groups={keymapRows(stored)}
      recording={recording}
      refused={refused}
      onRecord={noop}
      onReset={noop}
      onResetAll={noop}
    />
  );
}

export function SettingsKeyboardStatesScene() {
  return (
    <div className="grid h-full grid-cols-3 gap-8 overflow-hidden bg-background p-6 text-foreground">
      <ScenePart label="One rebound" gap={3}>
        {keyboard({ palette: "Mod+P" }, null, null)}
      </ScenePart>
      <ScenePart label="A conflict refused" gap={3}>
        {keyboard(undefined, null, {
          id: "terminal",
          message: "⌘K is taken by “Open or close the palette”.",
        })}
      </ScenePart>
      <ScenePart label="Recording" gap={3}>
        {keyboard(undefined, "terminal", null)}
      </ScenePart>
    </div>
  );
}
