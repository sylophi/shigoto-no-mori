import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import type { Project } from "@shigomori/contracts/schemas";
import type { DeviceStatusView } from "./deviceStatus.ts";

// A peer the account no longer lists. Its raw id would mean nothing to the
// reader.
export const UNNAMED_DEVICE = "the other device";

export interface DeviceRosterEntry {
  deviceId: string;
  label: string;
  icon: DeviceIcon;
  isThisDevice: boolean;
  status: DeviceStatusView | null;
}

// Ordered by how the user would ask: a machine that isn't there can't be
// missing a checkout yet.
export type DeviceBlock = "offline" | "no-project" | "no-grant";

export type DeviceTarget = DeviceRosterEntry & {
  // The identity-matched project on that device, which every scoped hook keys
  // off.
  project: Project | undefined;
  block: DeviceBlock | undefined;
};
