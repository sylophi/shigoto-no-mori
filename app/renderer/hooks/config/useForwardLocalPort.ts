// Client-scoped on purpose: which local ports are free is a fact about THIS
// machine. A preference equal to the remote port is stored as nothing.
import type { ClientConfig } from "@shigomori/contracts/schemas";
import { useClientConfigValue } from "@/hooks/config/useClientConfig";
import { useClientConfigPatch } from "./useClientConfigPatch";

function withPreference(
  current: ClientConfig | undefined,
  key: string,
  localPort: number | undefined,
): Pick<ClientConfig, "forwardLocalPorts"> {
  const next = { ...current?.forwardLocalPorts };
  if (localPort === undefined) delete next[key];
  else next[key] = localPort;
  return { forwardLocalPorts: Object.keys(next).length > 0 ? next : undefined };
}

// Shared so the per-row switch and the dialog's bulk forward agree.
export function preferredLocalPort(
  config: ClientConfig | undefined,
  deviceId: string,
  remotePort: number,
): number {
  return (
    config?.forwardLocalPorts?.[forwardKey(deviceId, remotePort)] ?? remotePort
  );
}

function forwardKey(deviceId: string, remotePort: number): string {
  return `${deviceId}:${remotePort}`;
}

export function useForwardLocalPort(deviceId: string, remotePort: number) {
  const key = forwardKey(deviceId, remotePort);
  const localPort = useClientConfigValue((data) =>
    preferredLocalPort(data, deviceId, remotePort),
  );
  const patch = useClientConfigPatch(
    (next: number | undefined, current) => withPreference(current, key, next),
    "Couldn't remember the local port",
  );
  return {
    localPort,
    setLocalPort: (next: number) =>
      patch.mutate(next === remotePort ? undefined : next),
  };
}
