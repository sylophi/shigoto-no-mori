import type { HubStatus, TunnelState } from "@shigomori/contracts/modules/hub";
import type { DeviceInfo } from "@shigomori/contracts/hubProtocol";
import { formatRelativeTime } from "../../lib/relativeTime.ts";
import {
  deviceStatusView,
  type DeviceStatusView,
  type RemoteDeviceStatus,
} from "../../lib/deviceStatus.ts";

export type DeviceRowStatus = DeviceStatusView;

const LOCAL_ONLY =
  "other devices can only reach this machine over the local network.";

export function tunnelNote(state: TunnelState | undefined): string | null {
  switch (state) {
    case "no-binary":
      return `No tunnel: no usable cloudflared (see the log), so ${LOCAL_ONLY}`;
    case "error":
      return `Tunnel is down (retrying). Until it's back, ${LOCAL_ONLY}`;
    case "starting":
      return `Tunnel starting… Until it's up, ${LOCAL_ONLY}`;
    default:
      return null;
  }
}

// This machine is never in the hub store, so its row reads its own socket.
// No snapshot yet reads as online.
export function thisDeviceRowStatus(
  socket: HubStatus["socket"] | null,
): DeviceRowStatus {
  if (socket === null || socket.phase === "connected") {
    return { tone: "emerald", label: "Online", reachable: true };
  }
  return deviceStatusView(socket);
}

export function peerRowStatus(
  device: DeviceInfo,
  hubStatus: RemoteDeviceStatus | undefined,
  now: number,
): DeviceRowStatus {
  if (hubStatus === undefined || hubStatus.phase === "stopped") {
    return {
      tone: "slate",
      label:
        device.lastSeenAt === null
          ? "Offline"
          : `Last seen ${formatRelativeTime(device.lastSeenAt, now)}`,
      reachable: false,
    };
  }
  return deviceStatusView(hubStatus);
}
