import { refreshQueries } from "@/lib/askAgain";
import {
  type HubRateLimitedError,
  isHubRateLimitedError,
} from "@shigomori/contracts/errors";
import { useEffect } from "react";
import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  accountContract,
  type AccountStatus,
} from "@shigomori/contracts/modules/account";
import type { DeviceInfo } from "@shigomori/contracts/hubProtocol";
import {
  MACHINE_FALLBACK_ICON,
  type DeviceIcon,
} from "@shigomori/contracts/deviceIcon";
import { type Deadline, deadlineIn, deadlinePassed } from "@/lib/deadline";
import { useHasLocalHost } from "@/lib/localHost";
import { shellKey, shellRead } from "@/lib/queryKeys";
import { type RendererApi, useApi } from "@/lib/runtime/pageApi";
import * as Atom from "effect/reactivity/Atom";
import { clientAtoms, shellState, shown } from "@/lib/runtime/atoms";
import {
  showing,
  useRegistry,
  useView,
  useViewErrorToast,
} from "@/lib/runtime/viewHooks";

// Never stale: account:changed says when to ask again.
export function useAccountStatus() {
  return useQuery({
    ...shellRead(useApi(), "account", "status"),
    staleTime: Infinity,
    meta: { errorTitle: "Couldn't read account status" },
  });
}

export function useLocalDeviceName(): string {
  const { data: account } = useAccountStatus();
  return account?.deviceName || "This device";
}

export function useLocalDevice(): { name: string; icon: DeviceIcon } {
  return { name: useLocalDeviceName(), icon: useLocalDeviceIcon() };
}

function useLocalDeviceIcon(): DeviceIcon {
  const hasLocalHost = useHasLocalHost();
  const { data: account } = useAccountStatus();
  return (
    account?.deviceIcon ?? (hasLocalHost ? MACHINE_FALLBACK_ICON : "browser")
  );
}

// Cooldown per QueryClient so callers do not keep drawing 429s before
// Retry-After elapses. Kept outside the query because a refetch with no data
// clears the previous error on start.
const listRefusals = new WeakMap<
  QueryClient,
  { readonly until: Deadline; readonly error: HubRateLimitedError }
>();

export const accountDevicesKey = shellKey("account", "listDevices");

export const accountDevicesQueryOptions = (api: RendererApi) =>
  queryOptions<readonly DeviceInfo[]>({
    queryKey: accountDevicesKey,
    queryFn: async ({ signal, client }) => {
      const refused = listRefusals.get(client);
      if (refused !== undefined && !deadlinePassed(refused.until)) {
        throw refused.error;
      }
      try {
        return await api.run(api.account.listDevices(), { signal });
      } catch (error) {
        if (isHubRateLimitedError(error)) {
          listRefusals.set(client, {
            until: deadlineIn((error.retryAfterSeconds ?? 0) * 1000),
            error,
          });
        }
        throw error;
      }
    },
    // Retained with no observer for remoteDeviceSync. Removed on sign-out.
    gcTime: Infinity,
    // DeviceRegistry renders errors inline.
    meta: { silentError: true },
  });

export function useAccountDevices() {
  return useQuery(accountDevicesQueryOptions(useApi()));
}

export function useWatchAccountChanges(): void {
  const api = useApi();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      api.listen(api.pushes(accountContract, "changed"), () => {
        refreshQueries(queryClient, { queryKey: shellKey("account") });
      }),
    [queryClient, api],
  );
}

// Mutations omit invalidateQueries because every write is followed by
// account:changed.
export const ENROLL_MUTATION_KEY = ["account", "enroll"];

export function useEnroll() {
  const api = useApi();
  return useMutation<AccountStatus, Error, () => Promise<string | null>>({
    mutationKey: ENROLL_MUTATION_KEY,
    mutationFn: async (mintToken) => {
      const token = await mintToken();
      if (!token) throw new Error("Clerk returned no session token");
      return api.run(api.account.enroll(token));
    },
    // Overrides the default "always": ClerkAccountSync asks once per session,
    // so an enroll that failed offline would not be asked again.
    networkMode: "online",
    meta: { errorTitle: "Couldn't enroll this device" },
  });
}

export function useAccountSignOut() {
  const api = useApi();
  return useMutation<void, Error, void>({
    mutationFn: () => api.run(api.account.signOut()),
    meta: { errorTitle: "Couldn't sign out" },
  });
}

export function useRevokeDevice() {
  const api = useApi();
  return useMutation<void, Error, string>({
    mutationFn: (deviceId) => api.run(api.account.revokeDevice(deviceId)),
    meta: { errorTitle: "Couldn't remove this device" },
  });
}

export function useSetDeviceName() {
  const api = useApi();
  return useMutation<AccountStatus, Error, { deviceId: string; name: string }>({
    mutationFn: (target) => api.run(api.account.setDeviceName(target)),
    meta: { errorTitle: "Couldn't rename the device" },
  });
}

export function useSetDeviceIcon() {
  const api = useApi();
  return useMutation<
    AccountStatus,
    Error,
    { deviceId: string; icon: DeviceIcon }
  >({
    mutationFn: (target) => api.run(api.account.setDeviceIcon(target)),
    meta: { errorTitle: "Couldn't change the device's icon" },
  });
}

const acceptsCommandsAtom = Atom.keepAlive(
  clientAtoms.atom(
    shellState((api) => ({
      read: api.account.acceptsCommands(),
      push: api.pushes(accountContract, "commandAccessChanged"),
    })),
  ),
);

export function useAcceptsCommands() {
  const state = useView(shown(acceptsCommandsAtom));
  useViewErrorToast(state, "Couldn't read command access");
  return { data: state.data, isError: state.error !== null };
}

export function useSetAcceptsCommands() {
  const api = useApi();
  const registry = useRegistry();
  return useMutation<void, Error, boolean>({
    mutationFn: (enabled) =>
      showing(
        registry,
        acceptsCommandsAtom,
        () => enabled,
        () => api.run(api.account.setAcceptsCommands(enabled)),
      ),
    // Restarts the atom if its initial read failed and ended the stream.
    onSettled: () => registry.refresh(acceptsCommandsAtom),
    meta: { errorTitle: "Couldn't change command access" },
  });
}
