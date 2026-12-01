import { useEffect } from "react";
import type { GlobalConfig } from "@shigomori/contracts/schemas";
import {
  changedKeys,
  keepTouched,
  useDirtyForm,
} from "@shigomori/ui/hooks/useDirtyForm.ts";
import {
  type DeviceFormState,
  fromDeviceConfig,
} from "@shigomori/ui/lib/settingsForm.ts";
import {
  storedDeviceSettings,
  useDeviceSettingsSave,
} from "@/hooks/config/useDeviceSettingsSave";
import { useRegisterSettingsEditor } from "./useSettingsEditors";

export function useDeviceSettingsForm(deviceId: string, config: GlobalConfig) {
  const save = useDeviceSettingsSave();
  const { form, setForm, savedSnapshot, setSavedSnapshot, isDirty, reseed } =
    useDirtyForm<DeviceFormState>(fromDeviceConfig(config));
  // Follows a config change from elsewhere, keeping the fields changed here
  // unsaved.
  useEffect(() => {
    reseed(fromDeviceConfig(config), keepTouched);
  }, [config, reseed]);

  const handleSave = async () => {
    if (!isDirty) return;
    const saved = savedSnapshot;
    try {
      await save.mutateAsync({ state: form, saved });
      // Only the fields this Save carried advance: a change the device made to
      // another field meanwhile stays the device's.
      setSavedSnapshot((prev) =>
        keepTouched(
          storedDeviceSettings(form),
          storedDeviceSettings(saved),
          prev,
        ),
      );
    } catch {
      // Surfaced by the mutation toast and the banner. The form stays dirty for
      // a retry.
    }
  };

  useRegisterSettingsEditor(deviceId, {
    isDirty,
    canSave:
      Object.keys(
        changedKeys(
          storedDeviceSettings(savedSnapshot),
          storedDeviceSettings(form),
        ),
      ).length > 0,
    isPending: save.isPending,
    isSuccess: save.isSuccess,
    save: handleSave,
    discard: () => {
      setForm(savedSnapshot);
      save.reset();
    },
  });

  return { form, setForm, saveError: save.error };
}
