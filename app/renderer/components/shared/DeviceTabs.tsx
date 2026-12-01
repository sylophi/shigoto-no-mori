import { capitalized } from "@shigomori/contracts/words";
import { useState, type ReactNode } from "react";
import {
  DeviceTabNoteView,
  StaleDeviceNoteView,
} from "@shigomori/ui/views/shared/DeviceTabBarView.tsx";
import { DeviceScope, type HostApi } from "@/hooks/remote/useHostScope";
import { useHostDevices } from "@/hooks/remote/useDevices";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { commandAccessOf, liveApi, statusViewOf } from "@/lib/remote/devices";
import {
  createExternalStore,
  useExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";
import type { DeviceRosterEntry as ViewRosterEntry } from "@shigomori/ui/lib/deviceRoster.ts";
import { useApi } from "@/lib/runtime/pageApi";

export interface DeviceRosterEntry extends ViewRosterEntry {
  api: HostApi | undefined;
}

export interface DeviceTab extends DeviceRosterEntry {
  block: "offline" | "no-grant" | undefined;
}

const leads = (entry: DeviceRosterEntry) =>
  entry.isThisDevice || entry.status?.reachable === true;

export function useDeviceRoster(): DeviceRosterEntry[] {
  const page = useApi();
  const entries = useHostDevices().map((device): DeviceRosterEntry => ({
    deviceId: device.deviceId,
    label: device.label,
    icon: device.icon,
    isThisDevice: device.isThisDevice,
    status: statusViewOf(device),
    api: liveApi(page, device),
  }));
  return [
    ...entries.filter(leads),
    ...entries.filter((entry) => !leads(entry)),
  ];
}

export function useDeviceTabs(): DeviceTab[] {
  const devices = useHostDevices();
  const tabs: DeviceTab[] = [];
  for (const entry of useDeviceRoster()) {
    const block = entry.isThisDevice
      ? undefined
      : !entry.status?.reachable
        ? "offline"
        : commandAccessOf(
              devices.find((device) => device.deviceId === entry.deviceId),
            ).canCommand
          ? undefined
          : "no-grant";
    tabs.push({ ...entry, block });
  }
  return tabs;
}

function resolvePick<T extends { deviceId: string }>(
  tabs: readonly T[],
  pickedId: string,
  initialId: string,
): T | undefined {
  return (
    tabs.find((tab) => tab.deviceId === pickedId) ??
    tabs.find((tab) => tab.deviceId === initialId) ??
    tabs[0]
  );
}

export function usePickedDevice<T extends DeviceTab>(
  tabs: readonly T[],
  initialId: string,
): [T | undefined, (deviceId: string) => void] {
  const [pickedId, setPickedId] = useState(initialId);
  return [resolvePick(tabs, pickedId, initialId), setPickedId];
}

// Keep raw pick across fallbacks so a late-arriving peer takes over once
// rostered.
const hostPick = createExternalStore<string | null>(null);

export function pickHostDevice(deviceId: string): void {
  if (hostPick.get() === deviceId) return;
  hostPick.publish(deviceId);
}

export function useHostDevicePick<T extends { deviceId: string }>(
  tabs: readonly T[],
): T | undefined {
  const localDeviceId = useApi().deviceId;
  const pick = useExternalStore(hostPick) ?? localDeviceId;
  return resolvePick(tabs, pick, localDeviceId);
}

export function DeviceTabPanel({
  tab,
  subject,
  children,
}: {
  tab: DeviceTab;
  subject: string;
  children: ReactNode;
}) {
  // Always wrap in DeviceScope so a "this device" tab escapes an enclosing peer
  // route scope. Key by deviceId so state resets instead of carrying over
  // between devices.
  const offline = tab.block === "offline";
  const offlineNote = `${capitalized(tab.label)} is offline, and ${subject} loads when it reconnects.`;
  return (
    <DeviceScope
      key={tab.deviceId}
      deviceId={tab.deviceId}
      absent={offline ? <DeviceTabNoteView note={offlineNote} /> : undefined}
    >
      {offline && <StaleDeviceNoteView note={offlineNote} />}
      {tab.block === "no-grant" ? (
        <DeviceTabNoteView note={peerReadOnlyNote(tab.label)} />
      ) : (
        children
      )}
    </DeviceScope>
  );
}
