import { useHostScope, type HostScope } from "@/hooks/remote/useHostScope";
import { useLiveApi } from "@/hooks/remote/useDevices";

// With a deviceId, its api is read through a selector, so surfaces outside
// that device's scope neither mount a DeviceScope for one read nor
// re-render on every roster transition.
export function useDeviceApi(deviceId?: string): {
  deviceId: string;
  api: HostScope["api"] | undefined;
} {
  const scope = useHostScope();
  const api = useLiveApi(deviceId);
  return deviceId === undefined ? scope : { deviceId, api };
}
