import { useMutation } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { changedKeys } from "@shigomori/ui/hooks/useDirtyForm.ts";
import type { DeviceFormState } from "@shigomori/ui/lib/settingsForm.ts";

// A launcher row persists only once both halves are filled in.
export function storedDeviceSettings(state: DeviceFormState): DeviceFormState {
  return {
    ...state,
    launchers: state.launchers.filter(
      (l) => l.label.trim().length > 0 && l.command.trim().length > 0,
    ),
  };
}

// Only the changed keys, so a key the device's own user changed meanwhile is
// never written back. The host treats absent as keep, so a changed key
// carries its value explicitly, default included.
export function useDeviceSettingsSave() {
  const { api } = useHostScope();
  return useMutation({
    mutationFn: async ({
      state,
      saved,
    }: {
      state: DeviceFormState;
      saved: DeviceFormState;
    }) => {
      const patch = changedKeys(
        storedDeviceSettings(saved),
        storedDeviceSettings(state),
      );
      if (Object.keys(patch).length === 0) return;
      await api.run(api.globalConfig.writeDeviceSettings({ patch }));
    },
    meta: { errorTitle: "Couldn't save settings" },
  });
}
