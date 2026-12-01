import { useLocalDevice } from "@/hooks/account/useAccount";
import { usePeers } from "@/hooks/remote/useDevices";
import { useApi } from "@/lib/runtime/pageApi";
import type { ForestDevice } from "@shigomori/ui/lib/forest.ts";
import { deviceStatusView } from "@shigomori/ui/lib/deviceStatus.ts";
import type { SidebarDeviceBadge } from "@shigomori/ui/views/sidebar/DeviceBadgeView.tsx";

// Off the registry rather than the rows on screen, so it holds whatever the
// device filter hides.
export function useDeviceBadges(): ReadonlyMap<string, SidebarDeviceBadge> {
  const devices = usePeers();
  const badges = new Map<string, SidebarDeviceBadge>();
  for (const device of devices) {
    const { tone, reachable } = deviceStatusView(device.status);
    badges.set(device.deviceId, {
      deviceId: device.deviceId,
      label: device.label,
      icon: device.icon,
      tone,
      reachable,
    });
  }
  return badges;
}

export function useThisDevice(): ForestDevice {
  const { name, icon } = useLocalDevice();
  return {
    deviceId: useApi().deviceId,
    label: name,
    icon,
    tone: "emerald",
    reachable: true,
    isThisDevice: true,
  };
}
