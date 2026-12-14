import { clientSetting } from "@shigomori/contracts/schemas/config";
import { useEffect, useState } from "react";
import { useClientConfigValue } from "../config/useClientConfig";
import { useWindowRoot } from "@/lib/themeRoot";

// Gates both the pause and its Settings toggle, so the two cannot disagree.
export const batterySupported =
  typeof navigator !== "undefined" && navigator.getBattery !== undefined;

// The wallpaper drift asks the compositor for a frame every vsync, most of
// the app's energy use while idle. Only the wallpaper pauses: a frozen
// spinner in a window being looked at reads as a hang.
export function usePauseAnimationsOnBattery(): void {
  const enabled = useClientConfigValue((config) =>
    clientSetting(config ?? {}, "pauseAnimationsOnBattery"),
  );
  const onBattery = useOnBattery();
  const root = useWindowRoot();

  useEffect(() => {
    root.classList.toggle("battery-pause", enabled && onBattery);
    return () => root.classList.remove("battery-pause");
  }, [root, enabled, onBattery]);
}

// `charging` is true when full, and a machine without a battery reports
// true, so only a real battery reads as on battery.
function useOnBattery(): boolean {
  const [onBattery, setOnBattery] = useState(false);
  useEffect(() => {
    if (!batterySupported) return;
    let battery: BatteryManager | undefined;
    let live = true;
    const sync = () => setOnBattery(battery?.charging === false);
    void navigator
      .getBattery?.()
      .then((b) => {
        if (!live) return;
        battery = b;
        sync();
        b.addEventListener("chargingchange", sync);
      })
      // A permissions policy can refuse it. Stay running, as on AC.
      .catch(() => undefined);
    return () => {
      live = false;
      battery?.removeEventListener("chargingchange", sync);
    };
  }, []);
  return onBattery;
}
