import {
  pinnedProjectKeys,
  sharedSettingKeys,
} from "@shigomori/contracts/sharedSettings";
import {
  useSetSharedSetting,
  useSharedSettingsView,
} from "./useSharedSettings";

export function usePinnedProjects(): ReadonlySet<string> {
  return new Set(useSharedSettingsView(pinnedProjectKeys));
}

export function useSetProjectPinned(groupKey: string) {
  const set = useSetSharedSetting(
    sharedSettingKeys.pinnedProject(groupKey),
    "Couldn't save the pin",
  );
  return (pinned: boolean) => set(pinned ? true : null);
}
