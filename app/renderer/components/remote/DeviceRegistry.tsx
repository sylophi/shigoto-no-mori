import { credentialRevoked } from "@shigomori/contracts/modules/hub";
import { useIsMutating } from "@tanstack/react-query";
import {
  isHubRefusal,
  isHubUnreachableError,
  errorMessageOf,
} from "@shigomori/contracts/errors";
import { ClerkSignOutButton } from "@/components/account/ClerkSignOutButton";
import { ErrorBanner } from "@shigomori/ui/primitives/error-banner.tsx";
import {
  useAccountDevices,
  useLocalDevice,
  useRevokeDevice,
} from "@/hooks/account/useAccount";
import {
  CLERK_SIGN_OUT_KEY,
  useAccountIdentity,
  useClerkSessionMissing,
} from "@/hooks/account/useClerkAccount";
import { usePeers } from "@/hooks/remote/useDevices";
import { commandAccessOf } from "@/lib/remote/devices";
import {
  useHubBlock,
  useHubStatus,
  useTunnelState,
} from "@/hooks/remote/useHubStatus";
import { useNow } from "@shigomori/ui/hooks/useNow.ts";
import { hostsProjects } from "@shigomori/ui/lib/deviceTraits.ts";
import { ClerkSignInButton } from "@/components/account/ClerkSignInButton";
import { DeviceRegistryRow } from "./DeviceRegistryRow";
import {
  AccountIdentityView,
  DeviceRegistryView,
  SignInBannerView,
} from "@shigomori/ui/views/remote/DeviceRegistryView.tsx";
import { useHostChipIndex } from "./deviceHostChips";
import {
  peerRowStatus,
  thisDeviceRowStatus,
} from "@shigomori/ui/views/remote/deviceRegistryStatus.ts";
import { useApi } from "@/lib/runtime/pageApi";

export function DeviceRegistry({ accountId }: { accountId: string }) {
  const api = useApi();
  const localDeviceId = api.deviceId;
  const local = useLocalDevice();
  const devicesQuery = useAccountDevices();
  const revokeDevice = useRevokeDevice();
  const hubDevices = usePeers();
  const hubById = new Map(
    hubDevices.map((device) => [device.deviceId, device] as const),
  );
  const tunnel = useTunnelState();
  const socket = useHubStatus()?.socket ?? null;
  const block = useHubBlock();
  const blockedMessage =
    block === null
      ? null
      : credentialRevoked(block)
        ? "This device was removed from the account, so it is signing out."
        : block.message;
  const hosts = useHostChipIndex(localDeviceId);
  const now = useNow();

  const self = {
    device: { deviceId: localDeviceId, platform: api.platform },
    isThisDevice: true,
    name: local.name,
    icon: local.icon,
    status: thisDeviceRowStatus(socket),
    access: commandAccessOf({ isThisDevice: true }),
    appVersion: api.appVersion,
  };
  // Clear peers on error so stale data is excluded from duplicate-name counts.
  const listed = devicesQuery.isError ? [] : (devicesQuery.data ?? []);
  const peers = listed
    .filter((device) => device.deviceId !== localDeviceId)
    .toSorted(
      (a, b) =>
        Number(hostsProjects(b.platform)) - Number(hostsProjects(a.platform)),
    )
    .map((device) => {
      const hubDevice = hubById.get(device.deviceId);
      return {
        device,
        isThisDevice: false,
        name: device.name,
        icon: device.icon,
        status: peerRowStatus(device, hubDevice?.status, now),
        access: commandAccessOf(hubDevice),
        appVersion: hubDevice?.appVersion ?? "",
      };
    });
  const nameCount = new Map<string, number>();
  for (const row of [self, ...peers]) {
    nameCount.set(row.name, (nameCount.get(row.name) ?? 0) + 1);
  }
  const rowOf = (row: typeof self) => (
    <DeviceRegistryRow
      key={row.device.deviceId}
      {...row}
      showId={(nameCount.get(row.name) ?? 0) > 1}
      chips={hosts.byDevice.get(row.device.deviceId) ?? []}
      // Gate on reachable so an unreachable peer does not suppress other rows'
      // empty states.
      chipsLoading={
        row.isThisDevice
          ? hosts.localLoading
          : hosts.remoteLoading && row.status.reachable
      }
      onRevokeDevice={() => revokeDevice.mutate(row.device.deviceId)}
      revokePending={
        revokeDevice.isPending && revokeDevice.variables === row.device.deviceId
      }
      tunnel={row.isThisDevice ? tunnel : undefined}
    />
  );

  return (
    <DeviceRegistryView
      account={<AccountIdentity accountId={accountId} />}
      signOut={<ClerkSignOutButton className="-my-1 text-muted-foreground" />}
      banner={
        block?.reason === "update-required" ? (
          <ErrorBanner>{block.message}</ErrorBanner>
        ) : blockedMessage !== null ? (
          <SignInBannerView signIn={<ClerkSignInButton />}>
            {blockedMessage}
          </SignInBannerView>
        ) : (
          <SessionMissingBanner />
        )
      }
      self={rowOf(self)}
      list={
        devicesQuery.isLoading
          ? { state: "loading" }
          : devicesQuery.isError
            ? {
                state: "failed",
                message:
                  blockedMessage === null
                    ? describeListError(devicesQuery.error)
                    : null,
              }
            : { state: "ready", rows: peers.map(rowOf) }
      }
    />
  );
}

function describeListError(error: unknown): string {
  if (isHubRefusal(error)) {
    return "The device hub refused this request, so the device list is unavailable.";
  }
  if (isHubUnreachableError(error)) {
    return (
      "Couldn't reach the device hub. Either you are offline, or this " +
      "build's hub URL doesn't point at a reachable Worker."
    );
  }
  return `Couldn't load the device list: ${errorMessageOf(error)}`;
}

function AccountIdentity({ accountId }: { accountId: string }) {
  return (
    <AccountIdentityView person={useAccountIdentity()} accountId={accountId} />
  );
}

// Suppress during sign-out because Clerk drops its session before the hub
// revoke completes.
function SessionMissingBanner() {
  const sessionMissing = useClerkSessionMissing();
  const signingOut = useIsMutating({ mutationKey: CLERK_SIGN_OUT_KEY }) > 0;
  if (!sessionMissing || signingOut) return null;
  return (
    <SignInBannerView signIn={<ClerkSignInButton />}>
      This device is still on the account, but you are no longer signed in. Sign
      in again as the same person to keep it there, or sign out to remove it.
    </SignInBannerView>
  );
}
