import {
  ALL_DEVICES,
  DeviceFilterBarView,
} from "@shigomori/ui/views/sidebar/DeviceFilterBarView.tsx";
import { setDeviceFilter, type DeviceFilter } from "./deviceFilter";

export function DeviceFilterBar({ choices, selected }: DeviceFilter) {
  return (
    <DeviceFilterBarView
      choices={choices}
      selectedId={selected?.deviceId ?? ALL_DEVICES}
      onPick={setDeviceFilter}
    />
  );
}
