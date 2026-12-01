import type { StatusTone } from "../primitives/status-dot.tsx";
import type { HubStatus } from "@shigomori/contracts/modules/hub";
import type { OutdatedSide } from "@shigomori/contracts/errors";

// "online" is rostered with no direct session yet, so not connected.
// "notSharing" is a session whose peer's sharing switch is off, so it serves
// nothing.
export type RemoteDeviceStatus =
  | HubStatus["socket"]
  | { phase: "online" }
  | { phase: "notSharing" }
  | { phase: "connected"; outdated: OutdatedSide; modules: readonly string[] }
  | { phase: "outdated"; outdated: OutdatedSide };

export type DeviceStatusView = {
  tone: StatusTone;
  label: string;
  reachable: boolean;
};

const UPDATE_NEEDED = { tone: "amber", label: "Update needed" } as const;

// `reachable` is derived once below, never per arm, so a phase can't disagree
// with its label.
function presentationOf(status: RemoteDeviceStatus): {
  tone: StatusTone;
  label: string;
} {
  switch (status.phase) {
    case "connected":
      return "outdated" in status
        ? UPDATE_NEEDED
        : { tone: "emerald", label: "Connected" };
    case "outdated":
      return UPDATE_NEEDED;
    // The keeper dials on presence and redials forever, so this reads as a dial
    // in flight.
    case "online":
    case "connecting":
      return { tone: "amber", label: "Connecting" };
    case "blocked":
      return { tone: "rose", label: "Blocked" };
    case "stopped":
      return { tone: "slate", label: "Off" };
    case "notSharing":
      return { tone: "slate", label: "Not sharing" };
  }
}

export const THIS_DEVICE_VIEW: DeviceStatusView = {
  tone: "emerald",
  label: "This device",
  reachable: true,
};

export const THIS_DEVICE_NOT_RESPONDING_VIEW: DeviceStatusView = {
  tone: "rose",
  label: "Not responding",
  reachable: false,
};

export function deviceTitle(
  label: string,
  status: DeviceStatusView | null,
): string {
  return `${label}, ${(status ?? THIS_DEVICE_VIEW).label}`;
}

export function deviceStatusView(status: RemoteDeviceStatus): DeviceStatusView {
  return {
    ...presentationOf(status),
    // "online" rejects every api call until the dial lands.
    reachable: status.phase === "connected",
  };
}
