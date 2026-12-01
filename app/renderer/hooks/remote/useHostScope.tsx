import type { HostApi } from "@/lib/runtime/Api";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createContext, use, useState, type ReactNode } from "react";
import {
  useDeviceReach,
  useRemoteDeviceLabel,
} from "@/hooks/remote/useDevices";
import { apiOf, isLiveStatus, remoteDeviceById } from "@/lib/remote/devices";
import { queryKeysFor, type QueryKeyRegistry } from "@/lib/queryKeys";
import { type RendererApi, useApi } from "@/lib/runtime/pageApi";

export type { HostApi };

export interface HostScope {
  deviceId: string;
  remote: boolean;
  hasHost: boolean;
  api: HostApi;
  keys: QueryKeyRegistry;
}

// Memoized per (page, deviceId) for referential stability in context and hook
// deps.
const scopes = new WeakMap<RendererApi, Map<string, HostScope>>();

function scopeFor(page: RendererApi, deviceId: string): HostScope {
  let byDevice = scopes.get(page);
  if (byDevice === undefined) {
    byDevice = new Map();
    scopes.set(page, byDevice);
  }
  let scope = byDevice.get(deviceId);
  if (scope === undefined) {
    const remote = deviceId !== page.deviceId;
    scope = {
      deviceId,
      remote,
      hasHost: remote || page.isElectron,
      api: apiOf(page, deviceId),
      keys: queryKeysFor(deviceId),
    };
    byDevice.set(deviceId, scope);
  }
  return scope;
}

const localHostScope = (page: RendererApi) => scopeFor(page, page.deviceId);

const HostScopeContext = createContext<HostScope | null>(null);

export function hostScopeOf(
  page: RendererApi,
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
): HostScope | undefined {
  const peer = remoteDeviceById(registry, deviceId);
  const live =
    deviceId === page.deviceId ||
    (peer !== undefined && isLiveStatus(peer.status));
  return live ? scopeFor(page, deviceId) : undefined;
}

// With `absent`, children show once the device is reached and stay mounted
// across blips, so form and scroll state survive. Without it they always show.
export function DeviceScope({
  deviceId,
  absent,
  children,
}: {
  deviceId: string;
  absent?: ReactNode;
  children: ReactNode;
}) {
  const page = useApi();
  const reach = useDeviceReach(deviceId);
  const live = reach.kind === "this" || reach.kind === "live";
  const [shownId, setShownId] = useState(live ? deviceId : undefined);
  const nextShownId = live
    ? deviceId
    : reach.kind === "gone"
      ? undefined
      : shownId;
  if (nextShownId !== shownId) setShownId(nextShownId);
  const kept = nextShownId === deviceId && reach.kind !== "notSharing";
  if (absent !== undefined && !kept) return absent;
  return (
    <HostScopeContext value={scopeFor(page, deviceId)}>
      {children}
    </HostScopeContext>
  );
}

const DestinationContext = createContext<HostScope | null>(null);

export function DestinationProvider({
  peer,
  children,
}: {
  peer: Pick<HostScope, "deviceId"> | null;
  children: ReactNode;
}) {
  const page = useApi();
  return (
    <DestinationContext value={scopeFor(page, peer?.deviceId ?? page.deviceId)}>
      {children}
    </DestinationContext>
  );
}

export function useDestinationScope(): HostScope {
  const page = useApi();
  return use(DestinationContext) ?? localHostScope(page);
}

export function DestinationScope({ children }: { children: ReactNode }) {
  return (
    <HostScopeContext value={useDestinationScope()}>
      {children}
    </HostScopeContext>
  );
}

export function useHostScope(): HostScope {
  const page = useApi();
  return use(HostScopeContext) ?? localHostScope(page);
}

export function useScopedDeviceLabel(): string {
  return useRemoteDeviceLabel(useHostScope().deviceId);
}
