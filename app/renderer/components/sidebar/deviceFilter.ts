// A module store because the phone layout unmounts the forest between its tabs.
// Session-only on purpose: a relaunch that hid machines' work would read as
// work lost.
import {
  useDeviceRoster,
  type DeviceRosterEntry,
} from "@/components/shared/DeviceTabs";
import {
  createExternalStore,
  useExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";

const store = createExternalStore<string | null>(null);

export function setDeviceFilter(deviceId: string | null): void {
  if (store.get() !== deviceId) store.publish(deviceId);
}

export interface DeviceFilter {
  choices: DeviceRosterEntry[];
  // A pick naming a device no longer offered reads as All, and comes back with
  // the peer.
  selected: DeviceRosterEntry | null;
}

export function useDeviceFilter(): DeviceFilter {
  const picked = useExternalStore(store);
  const choices = useDeviceRoster();
  return {
    choices,
    selected: choices.find((entry) => entry.deviceId === picked) ?? null,
  };
}
