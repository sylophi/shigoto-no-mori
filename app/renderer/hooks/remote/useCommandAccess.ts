import type { CommandAccess } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { useHostScope, type HostApi } from "@/hooks/remote/useHostScope";
import { usePeer, usePeers } from "@/hooks/remote/useDevices";
import { commandAccessOf, type Device, liveApi } from "@/lib/remote/devices";
import { type RendererApi, useApi } from "@/lib/runtime/pageApi";

export function useCommandAccess(): CommandAccess {
  return useDeviceCommandAccess(useHostScope().deviceId);
}

export function useDeviceCommandAccess(deviceId: string): CommandAccess {
  const page = useApi();
  const peer = usePeer(deviceId);
  return commandAccessOf(
    deviceId === page.deviceId ? { isThisDevice: true } : peer,
  );
}

// A verdict not in yet counts as commandable, as canCommand has it.
function commandableApiOf(
  page: RendererApi,
  device: Device | undefined,
): HostApi | undefined {
  return device !== undefined && commandAccessOf(device).canCommand
    ? liveApi(page, device)
    : undefined;
}

export function useCommandableApi(): (deviceId: string) => HostApi | undefined {
  const page = useApi();
  const devices = usePeers();
  return (deviceId) =>
    commandableApiOf(
      page,
      devices.find((device) => device.deviceId === deviceId),
    );
}

// For sidebar rows, which read outside any host scope.
export function useCommandableDeviceApi(
  deviceId: string | undefined,
): HostApi | undefined {
  const page = useApi();
  const peer = usePeer(deviceId);
  if (deviceId === page.deviceId) return page.isElectron ? page : undefined;
  return peer?.hostsProjects === true
    ? commandableApiOf(page, peer)
    : undefined;
}
