import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import type { StatusTone } from "@shigomori/ui/primitives/status-dot.tsx";
import { useAccountStatus, useSetDeviceIcon } from "@/hooks/account/useAccount";
import { DeviceIconPickerView } from "@shigomori/ui/views/remote/DeviceIconPickerView.tsx";

export function DeviceIconPicker({
  deviceId,
  isThisDevice,
  icon,
  tone,
  label,
}: {
  deviceId: string;
  isThisDevice: boolean;
  icon: DeviceIcon;
  tone: StatusTone;
  label: string;
}) {
  const setDeviceIcon = useSetDeviceIcon();
  const status = useAccountStatus().data;
  return (
    <DeviceIconPickerView
      icon={icon}
      tone={tone}
      label={label}
      detected={isThisDevice ? (status?.detectedDeviceIcon ?? icon) : undefined}
      disabled={setDeviceIcon.isPending}
      onPick={(next) => {
        if (next !== icon) setDeviceIcon.mutate({ deviceId, icon: next });
      }}
    />
  );
}
