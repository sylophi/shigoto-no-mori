import { useEffect, useEffectEvent, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { EditorFooterView } from "@shigomori/ui/views/shared/EditorFooterView.tsx";
import { patchClientConfig } from "@/hooks/config/useClientConfig";
import { useSettingsSave } from "@/hooks/config/useSettingsSave";
import {
  type ClientFormState,
  fromClientConfig,
} from "@shigomori/ui/lib/settingsForm.ts";
import {
  pickHostDevice,
  useDeviceRoster,
  useHostDevicePick,
  type DeviceRosterEntry,
} from "@/components/shared/DeviceTabs";
import { DeviceTabBarView } from "@shigomori/ui/views/shared/DeviceTabBarView.tsx";
import { LayoutSectionView } from "@shigomori/ui/views/settings/LayoutSectionView.tsx";
import { resetLayout } from "@/store/layout";
import { UpdateMark } from "@shigomori/ui/primitives/status-dot.tsx";
import { useHostDevices } from "@/hooks/remote/useDevices";
import {
  useOutdatedDevices,
  useStagedUpdates,
} from "@/hooks/system/useUpdater";
import {
  fieldSetter,
  keepTouched,
  useDirtyForm,
} from "@shigomori/ui/hooks/useDirtyForm.ts";
import { useLook } from "@/hooks/ui/useLook";
import { useHasLocalHost } from "@/lib/localHost";
import { holdThemeRotation } from "@/lib/themeRotation";
import type {
  ClientConfig,
  GlobalConfig,
  Theme,
} from "@shigomori/contracts/schemas";
import {
  type DarkTheme,
  darkTwin,
  type LightTheme,
  lightTwin,
} from "@shigomori/ui/lib/themes.ts";
import { AppearanceSection } from "./AppearanceSection";
import { WorktreePrefixesSection } from "./WorktreePrefixesSection";
import { LaunchToolsPanel } from "./LaunchToolsPanel";
import { deviceSections } from "./deviceSections";
import { HostPanels } from "./SettingsPanel";
import { VersionSection } from "./VersionSection";
import { BuildVersionLineView } from "@shigomori/ui/views/settings/VersionSectionView.tsx";
import { PeerDeviceSettings } from "./PeerDeviceSettings";
import { SettingsSectionChips } from "./SettingsSectionChips";
import { NotificationsSectionView } from "@shigomori/ui/views/settings/NotificationsSectionView.tsx";
import { KeyboardSection } from "./KeyboardSection";
import { SidebarSection } from "./SidebarSection";
import {
  MountOnceVisited,
  SettingsPanelView,
} from "@shigomori/ui/views/settings/SettingsPanelView.tsx";
import { landOnStagedUpdate, useActiveSettingsTab } from "./settingsNav";
import {
  APPEARANCE_TAB,
  GENERAL_TAB,
  isHostTab,
  KEYBOARD_TAB,
  LAUNCH_TAB,
  settingsPanelId,
  SECTION_LABELS,
  type SettingsTab,
  VISITORS_TAB,
} from "@shigomori/ui/views/settings/settingsSections.ts";
import { offersUpdateAll, UpdateAllButton } from "./UpdateAllButton";
import { VisitorsSection } from "@/components/visitors/VisitorsSection";
import { useVillageLife } from "@/hooks/config/useVillageLife";
import {
  SettingsEditorRegistryProvider,
  useSettingsEditorRegistry,
} from "./useSettingsEditors";
import { useDeviceSettingsForm } from "./useDeviceSettingsForm";
import { ChangelogDialog } from "./ChangelogDialog";
import {
  ClientVersionSectionView,
  NoDevicesView,
  type SettingsHeading,
  SettingsPageView,
} from "@shigomori/ui/views/settings/SettingsFormView.tsx";
import { useApi } from "@/lib/runtime/pageApi";
import { useRegistry } from "@/lib/runtime/viewHooks";

export function SettingsForm(props: {
  initialConfig: GlobalConfig;
  initialClientConfig: ClientConfig;
}) {
  const editors = useSettingsEditorRegistry();
  return (
    <SettingsEditorRegistryProvider registry={editors.registry}>
      <SettingsPage {...props} editors={editors} />
    </SettingsEditorRegistryProvider>
  );
}

function SettingsPage({
  initialConfig,
  initialClientConfig,
  editors,
}: {
  initialConfig: GlobalConfig;
  initialClientConfig: ClientConfig;
  editors: ReturnType<typeof useSettingsEditorRegistry>;
}) {
  const api = useApi();
  const registry = useRegistry();
  const localDeviceId = api.deviceId;
  const hasLocalHost = useHasLocalHost();
  const save = useSettingsSave();
  const reset = useMutation({
    mutationFn: () =>
      Promise.all([
        patchClientConfig(api, registry, { terminalFontSize: undefined }),
        hasLocalHost && api.run(api.window.resetLayout()),
      ]),
    meta: { errorTitle: "Couldn't reset the layout" },
  });
  const { setOverride } = useLook();
  const peers = useHostDevices().filter((device) => !device.isThisDevice);
  const roster = useDeviceRoster();
  const activeTab = useActiveSettingsTab();
  const hostTab = isHostTab(activeTab) ? activeTab : undefined;
  const picked = useHostDevicePick(roster);
  const hostTabFor = (deviceId: string) =>
    picked?.deviceId === deviceId ? hostTab : undefined;
  const villageLife = useVillageLife();

  const seed = fromClientConfig(initialClientConfig);
  const { form, setForm, savedSnapshot, setSavedSnapshot, isDirty, reseed } =
    useDirtyForm<ClientFormState>(seed);
  const setField = fieldSetter(setForm);
  const seedJson = JSON.stringify(seed);
  useEffect(() => {
    reseed(JSON.parse(seedJson) as ClientFormState, keepTouched);
  }, [seedJson, reseed]);
  // Lifted here so SidebarSection can read the staged terrier toggle.
  const deviceForm = useDeviceSettingsForm(localDeviceId, initialConfig);

  useEffect(() => holdThemeRotation(), []);

  const dropPreviews = useEffectEvent(() => setOverride(null));
  useEffect(() => () => dropPreviews(), []);

  const handleSave = async () => {
    const saved = savedSnapshot;
    try {
      await save.mutateAsync({ state: form, saved });
      // Advance only saved fields so concurrent edits from another window
      // survive.
      setSavedSnapshot((prev) => keepTouched(form, saved, prev));
    } catch {
      // Surfaced by the mutation toast and saveError.
    }
    // Provider clears the override once saved state catches up.
  };

  const handleDiscard = () => {
    setForm(savedSnapshot);
    save.reset();
    setOverride(null);
  };

  const pickTheme = (theme: Theme) => {
    setForm((prev) => ({ ...prev, theme }));
    setOverride({ theme });
  };

  const setDoubutsu = (next: boolean) => {
    setForm((prev) => ({ ...prev, doubutsu: next }));
    setOverride({ doubutsu: next });
  };

  const pickPair = (lightTheme: LightTheme, darkTheme: DarkTheme) => {
    setForm((prev) => ({ ...prev, lightTheme, darkTheme }));
    setOverride({ light: lightTheme, dark: darkTheme });
  };
  const pickLightTheme = (lightTheme: LightTheme) => {
    if (form.themeRotation) return pickPair(lightTheme, darkTwin(lightTheme));
    setForm((prev) => ({ ...prev, lightTheme }));
    setOverride({ light: lightTheme });
  };
  const pickDarkTheme = (darkTheme: DarkTheme) => {
    if (form.themeRotation) return pickPair(lightTwin(darkTheme), darkTheme);
    setForm((prev) => ({ ...prev, darkTheme }));
    setOverride({ dark: darkTheme });
  };
  const setThemeRotation = (next: boolean) => {
    setForm((prev) => ({ ...prev, themeRotation: next }));
    if (next) pickPair(form.lightTheme, darkTwin(form.lightTheme));
  };

  const { summary: deviceForms, saveAll, discardAll } = editors;
  const anyDirty = isDirty || deviceForms.isDirty;
  const anyToSave = isDirty || deviceForms.canSave;
  const anyPending = save.isPending || deviceForms.isPending;
  const anySuccess = save.isSuccess || deviceForms.isSuccess;

  const handleSaveAll = async () => {
    if (isDirty) await handleSave();
    await saveAll();
  };
  const handleDiscardAll = () => {
    handleDiscard();
    discardAll();
  };

  const updates = useStagedUpdates();
  useStagedUpdateLanding(updates);

  const heading = headingFor(activeTab);
  // Show the tab bar whenever any peer exists so the user sees which device is
  // selected.
  const tabs =
    hostTab !== undefined &&
    picked !== undefined &&
    roster.some((entry) => !entry.isThisDevice) ? (
      <HostTabBar
        roster={roster}
        picked={picked.deviceId}
        updates={hostTab === GENERAL_TAB ? updates : undefined}
      />
    ) : undefined;

  return (
    <SettingsPageView
      heading={heading}
      tabs={tabs}
      chips={
        <SettingsSectionChips
          activeTab={activeTab}
          update={Object.keys(updates).length > 0}
        />
      }
      saveError={(save.error ?? deviceForm.saveError)?.message ?? null}
      footer={
        <EditorFooterView
          isDirty={anyDirty}
          isPending={anyPending}
          isSuccess={anySuccess}
          canSave={anyToSave}
          onDiscard={handleDiscardAll}
          onSave={() => void handleSaveAll()}
        />
      }
    >
      <SettingsPanelView
        id={settingsPanelId(APPEARANCE_TAB)}
        active={activeTab === APPEARANCE_TAB}
      >
        <AppearanceSection
          theme={form.theme}
          onPick={pickTheme}
          doubutsu={form.doubutsu}
          onDoubutsuChange={setDoubutsu}
          lightTheme={form.lightTheme}
          onLightThemeChange={pickLightTheme}
          darkTheme={form.darkTheme}
          onDarkThemeChange={pickDarkTheme}
          themeRotation={form.themeRotation}
          onThemeRotationChange={setThemeRotation}
          themeRotationEvery={form.themeRotationEvery}
          onThemeRotationEveryChange={setField("themeRotationEvery")}
          pauseAnimationsOnBattery={form.pauseAnimationsOnBattery}
          onPauseAnimationsOnBatteryChange={setField(
            "pauseAnimationsOnBattery",
          )}
          darkTerminals={form.darkTerminals}
          onDarkTerminalsChange={setField("darkTerminals")}
          terminalFontSize={form.terminalFontSize}
          onTerminalFontSizeChange={setField("terminalFontSize")}
          villageLife={form.villageLife}
          onVillageLifeChange={setField("villageLife")}
          villageNews={form.villageNews}
          onVillageNewsChange={setField("villageNews")}
        />
        <LayoutSectionView
          onReset={() => {
            resetLayout();
            setField("terminalFontSize")(undefined);
            reset.mutate();
          }}
          zoom={hasLocalHost}
          {...(hasLocalHost && {
            widenForSideTerminals: {
              checked: form.widenForSideTerminals,
              onCheckedChange: setField("widenForSideTerminals"),
            },
          })}
        />
        <SidebarSection
          form={form}
          setForm={setForm}
          terrier={deviceForm.form.terrier}
        />
        {hasLocalHost && (
          <NotificationsSectionView form={form} setForm={setForm} />
        )}
        <WorktreePrefixesSection list="hidden" />
        <WorktreePrefixesSection list="grouped" />
        {!hasLocalHost && <ClientVersionSection />}
      </SettingsPanelView>

      {hasLocalHost && (
        <SettingsPanelView
          id={settingsPanelId(LAUNCH_TAB)}
          active={activeTab === LAUNCH_TAB}
        >
          <LaunchToolsPanel
            form={deviceForm.form}
            setForm={deviceForm.setForm}
          />
        </SettingsPanelView>
      )}

      <SettingsPanelView
        id={settingsPanelId(KEYBOARD_TAB)}
        active={activeTab === KEYBOARD_TAB}
      >
        <KeyboardSection form={form} setForm={setForm} />
      </SettingsPanelView>

      {villageLife && (
        <SettingsPanelView
          id={settingsPanelId(VISITORS_TAB)}
          active={activeTab === VISITORS_TAB}
        >
          <VisitorsSection />
        </SettingsPanelView>
      )}

      {hasLocalHost && (
        <HostPanels
          deviceId={localDeviceId}
          active={hostTabFor(localDeviceId)}
          sections={deviceSections({
            form: deviceForm.form,
            setForm: deviceForm.setForm,
            version: (
              <VersionSection
                version={
                  <BuildVersionLineView
                    version={__APP_VERSION__}
                    commit={__APP_COMMIT__}
                  />
                }
                installed={__APP_VERSION__}
              />
            ),
            commands: true,
            dangerZone: true,
          })}
        />
      )}

      {peers.map((device) => (
        // Mount on first visit so opening Settings does not fetch every peer's
        // config.
        <MountOnceVisited
          key={device.deviceId}
          visited={hostTabFor(device.deviceId) !== undefined}
        >
          <PeerDeviceSettings
            device={device}
            active={hostTabFor(device.deviceId)}
          />
        </MountOnceVisited>
      ))}

      {hostTab !== undefined && picked === undefined && <NoDevicesView />}
    </SettingsPageView>
  );
}

// Capture updates on arrival so background checks do not switch tabs mid-edit.
function useStagedUpdateLanding(
  updates: Readonly<Record<string, string>>,
): void {
  const [stagedOnArrival] = useState(updates);
  useEffect(() => {
    landOnStagedUpdate(stagedOnArrival);
  }, [stagedOnArrival]);
}

function ClientVersionSection() {
  const [changelogOpen, setChangelogOpen] = useState(false);
  return (
    <ClientVersionSectionView
      version={__APP_VERSION__}
      commit={__APP_COMMIT__}
      onOpenChangelog={() => setChangelogOpen(true)}
      changelog={
        changelogOpen && (
          <ChangelogDialog
            installed={__APP_VERSION__}
            staged={null}
            onClose={() => setChangelogOpen(false)}
          />
        )
      }
    />
  );
}

function HostTabBar({
  roster,
  picked,
  updates,
}: {
  roster: readonly DeviceRosterEntry[];
  picked: string;
  updates: Readonly<Record<string, string>> | undefined;
}) {
  const { outdated } = useOutdatedDevices();
  return (
    <DeviceTabBarView
      tabs={roster.map((entry) => {
        const version = updates?.[entry.deviceId];
        return {
          ...entry,
          badge: version !== undefined && <UpdateMark version={version} />,
        };
      })}
      selectedId={picked}
      onSelect={pickHostDevice}
      trailing={
        updates && offersUpdateAll(outdated) ? (
          <UpdateAllButton outdated={outdated} />
        ) : undefined
      }
    />
  );
}

function headingFor(activeTab: SettingsTab): SettingsHeading {
  if (activeTab === VISITORS_TAB) {
    return {
      eyebrow: "Village life",
      title: "Visitors",
      watermark: "来客",
      page: "visitors",
    };
  }
  return {
    eyebrow: "Settings",
    title: SECTION_LABELS[activeTab],
  };
}
