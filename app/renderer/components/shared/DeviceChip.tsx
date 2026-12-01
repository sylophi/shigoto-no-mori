import { DeviceChipView } from "@shigomori/ui/views/shared/DeviceChipView.tsx";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useDevice } from "@/hooks/remote/useDevices";
import { deviceStatusView } from "@shigomori/ui/lib/deviceStatus.ts";

export function DeviceChip() {
  const { deviceId, remote } = useHostScope();
  const device = useDevice(deviceId);
  if (!remote || device === undefined) return null;
  return (
    <DeviceChipView
      label={device.label}
      icon={device.icon}
      status={deviceStatusView(device.status)}
    />
  );
}
