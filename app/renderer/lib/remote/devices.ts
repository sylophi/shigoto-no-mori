import * as Equal from "effect/Equal";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { CommandAccess } from "@shigomori/ui/lib/commandAccessCopy.ts";
import type { HostApi } from "@/lib/runtime/Api";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { hostsProjects } from "@shigomori/ui/lib/deviceTraits.ts";
import {
  type DeviceStatusView,
  deviceStatusView,
  type RemoteDeviceStatus,
  THIS_DEVICE_NOT_RESPONDING_VIEW,
} from "@shigomori/ui/lib/deviceStatus.ts";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";

export type RemoteDevice = {
  deviceId: string;
  label: string;
  platform: string;
  icon: DeviceIcon;
  status: RemoteDeviceStatus;
  appVersion: string;
  acceptsCommands?: boolean;
};

export type Device = Omit<RemoteDevice, "platform"> & {
  isThisDevice: boolean;
  hostsProjects: boolean;
};

export function peerOf(peer: RemoteDevice): Device {
  const { platform, ...rest } = peer;
  return {
    ...rest,
    isThisDevice: false,
    hostsProjects: hostsProjects(platform),
  };
}

// Includes "online" because calls made while dialing join the in-flight dial.
export function isLiveStatus(status: RemoteDeviceStatus): boolean {
  return status.phase === "connected" || status.phase === "online";
}

export function isLive(device: Device): boolean {
  return device.isThisDevice || isLiveStatus(device.status);
}

export function apiOf(page: RendererApi, deviceId: string): HostApi {
  return deviceId === page.deviceId ? page : page.peerApi(deviceId);
}

export function liveApi(
  page: RendererApi,
  device: Device,
): HostApi | undefined {
  return isLive(device) ? apiOf(page, device.deviceId) : undefined;
}

export function statusViewOf(device: Device): DeviceStatusView | null {
  if (!device.isThisDevice) return deviceStatusView(device.status);
  return device.status.phase === "connected"
    ? null
    : THIS_DEVICE_NOT_RESPONDING_VIEW;
}

const GRANTED: CommandAccess = {
  granted: true,
  isLoading: false,
  canCommand: true,
};
const PENDING: CommandAccess = {
  granted: false,
  isLoading: true,
  canCommand: true,
};
const REFUSED: CommandAccess = {
  granted: false,
  isLoading: false,
  canCommand: false,
};

export function commandAccessOf(
  device: Pick<Device, "isThisDevice" | "acceptsCommands"> | undefined,
): CommandAccess {
  if (device?.isThisDevice === true) return GRANTED;
  const accepts = device?.acceptsCommands;
  if (accepts === undefined) return PENDING;
  return accepts ? GRANTED : REFUSED;
}

export const remoteDevicesAtom = Atom.keepAlive(
  Atom.make<readonly RemoteDevice[]>([]),
);

function sameDevice(a: RemoteDevice, b: RemoteDevice): boolean {
  return (
    a.deviceId === b.deviceId &&
    a.label === b.label &&
    a.icon === b.icon &&
    a.appVersion === b.appVersion &&
    a.acceptsCommands === b.acceptsCommands &&
    Equal.equals(a.status, b.status)
  );
}

// Preserves unchanged entry references and skips publishing on no-op rebuilds.
export function setRemoteDevices(
  registry: AtomRegistry.AtomRegistry,
  devices: readonly RemoteDevice[],
): void {
  const snapshot = registry.get(remoteDevicesAtom);
  const previous = new Map(snapshot.map((device) => [device.deviceId, device]));
  let changed = devices.length !== snapshot.length;
  const next = devices.map((device, index) => {
    const old = previous.get(device.deviceId);
    const kept = old !== undefined && sameDevice(old, device) ? old : device;
    if (kept !== snapshot[index]) changed = true;
    return kept;
  });
  if (changed) registry.set(remoteDevicesAtom, next);
}

export function remoteDeviceById(
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
): RemoteDevice | undefined {
  return registry
    .get(remoteDevicesAtom)
    .find((device) => device.deviceId === deviceId);
}
