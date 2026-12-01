import {
  createExternalStore,
  useExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";
import {
  APPEARANCE_TAB,
  GENERAL_TAB,
  isHostTab,
  KEYBOARD_TAB,
  LAUNCH_TAB,
  settingsPanelId,
  type SettingsTab,
  VISITORS_TAB,
} from "@shigomori/ui/views/settings/settingsSections.ts";
import { useVillageLife } from "@/hooks/config/useVillageLife";
import { useHasLocalHost } from "@/lib/localHost";
import {
  pickHostDevice,
  useDeviceRoster,
  useHostDevicePick,
} from "@/components/shared/DeviceTabs";

// Module state on purpose: the selection only needs to last this window's
// lifetime.

const selectedTab = createExternalStore<string>(APPEARANCE_TAB);

export function selectSettingsTab(tab: string): void {
  if (selectedTab.get() === tab) return;
  selectedTab.publish(tab);
}

export function useActiveSettingsTab(): SettingsTab {
  const hasLocalHost = useHasLocalHost();
  const selected = useExternalStore(selectedTab);
  const villageLife = useVillageLife();
  if (
    selected === APPEARANCE_TAB ||
    selected === KEYBOARD_TAB ||
    isHostTab(selected)
  ) {
    return selected;
  }
  if (selected === VISITORS_TAB && villageLife) return selected;
  if (hasLocalHost && selected === LAUNCH_TAB) return selected;
  return hasLocalHost ? GENERAL_TAB : APPEARANCE_TAB;
}

export function useSettingsPanelControls(): (
  tab: string,
) => string | undefined {
  const picked = useHostDevicePick(useDeviceRoster());
  return (tab) =>
    !isHostTab(tab)
      ? settingsPanelId(tab)
      : picked && settingsPanelId(tab, picked.deviceId);
}

// The first visit while an update is staged lands on its device's General
// section. Once per device and version, then the visitor's own choice stands.
const noticedUpdates = new Set<string>();

// The first one not yet noticed wins, so a peer's update staged behind an
// already-seen local one still gets its visit.
export function landOnStagedUpdate(
  updates: Readonly<Record<string, string>>,
): void {
  for (const [deviceId, version] of Object.entries(updates)) {
    const update = `${deviceId}@${version}`;
    if (noticedUpdates.has(update)) continue;
    noticedUpdates.add(update);
    selectSettingsTab(GENERAL_TAB);
    pickHostDevice(deviceId);
    return;
  }
}
