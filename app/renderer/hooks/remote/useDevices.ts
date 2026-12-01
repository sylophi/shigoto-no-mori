import { useAtomValue } from "@effect/atom-react";
import {
  MACHINE_FALLBACK_ICON,
  type DeviceIcon,
} from "@shigomori/contracts/deviceIcon";
import { UNNAMED_DEVICE } from "@shigomori/ui/lib/deviceRoster.ts";
import { useExternalStore } from "@shigomori/ui/lib/externalStore.ts";
import { useLocalDevice } from "@/hooks/account/useAccount";
import {
  type Device,
  isLive,
  liveApi,
  peerOf,
  remoteDevicesAtom,
} from "@/lib/remote/devices";
import type { HostApi } from "@/lib/runtime/Api";
import { hostAnswering } from "@/lib/runtime/hostAnswering";
import { useApi } from "@/lib/runtime/pageApi";

function useThisDevice(): Device {
  const page = useApi();
  const local = useLocalDevice();
  const answering = useExternalStore(hostAnswering);
  return {
    deviceId: page.deviceId,
    label: local.name,
    icon: local.icon,
    status: answering ? { phase: "connected" } : { phase: "stopped" },
    appVersion: page.appVersion,
    acceptsCommands: true,
    isThisDevice: true,
    hostsProjects: page.isElectron,
  };
}

export function usePeers(): Device[] {
  return useAtomValue(remoteDevicesAtom).map(peerOf);
}

export function useDevices(): Device[] {
  return [useThisDevice(), ...usePeers()];
}

export function usePeer(deviceId: string | undefined): Device | undefined {
  const peer = useAtomValue(remoteDevicesAtom, (devices) =>
    devices.find((entry) => entry.deviceId === deviceId),
  );
  return peer === undefined ? undefined : peerOf(peer);
}

export function useDevice(deviceId: string | undefined): Device | undefined {
  const page = useApi();
  const thisDevice = useThisDevice();
  const peer = usePeer(deviceId);
  return deviceId === page.deviceId ? thisDevice : peer;
}

export type DeviceReach =
  | { kind: "gone"; device: undefined }
  | { kind: "this" | "live" | "away" | "notSharing"; device: Device };

export function useDeviceReach(deviceId: string): DeviceReach {
  const device = useDevice(deviceId);
  if (device === undefined) return { kind: "gone", device };
  if (device.isThisDevice) return { kind: "this", device };
  if (device.status.phase === "notSharing") {
    return { kind: "notSharing", device };
  }
  return { kind: isLive(device) ? "live" : "away", device };
}

export function useHostDevices(): Device[] {
  return useDevices().filter(
    (device) => device.hostsProjects && device.status.phase !== "notSharing",
  );
}

export function useEveryHost(): {
  deviceId: string;
  api: HostApi | undefined;
}[] {
  const page = useApi();
  return useHostDevices().map((device) => ({
    deviceId: device.deviceId,
    api: liveApi(page, device),
  }));
}

export function useLiveApi(deviceId: string | undefined): HostApi | undefined {
  const page = useApi();
  const peer = usePeer(deviceId);
  if (deviceId === page.deviceId) return page;
  return peer === undefined ? undefined : liveApi(page, peer);
}

export function useDeviceIcon(deviceId: string): DeviceIcon {
  return useDevice(deviceId)?.icon ?? MACHINE_FALLBACK_ICON;
}

export function useRemoteDeviceLabel(deviceId: string): string {
  return usePeer(deviceId)?.label ?? UNNAMED_DEVICE;
}

export function useDeviceName(deviceId: string): string {
  const page = useApi();
  const label = useRemoteDeviceLabel(deviceId);
  return deviceId === page.deviceId ? "this device" : label;
}

export function useDeviceProperName(deviceId: string): string {
  return useDevice(deviceId)?.label ?? UNNAMED_DEVICE;
}
