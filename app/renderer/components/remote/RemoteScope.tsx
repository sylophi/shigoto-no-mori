import { useNavigate, useParams } from "@tanstack/react-router";
import type { ComponentType, ReactElement } from "react";
import {
  useAccountDevices,
  useAccountStatus,
} from "@/hooks/account/useAccount";
import { DeviceScope } from "@/hooks/remote/useHostScope";
import { useHasLocalHost } from "@/lib/localHost";
import { useApi } from "@/lib/runtime/pageApi";
import { type DeviceReach, useDeviceReach } from "@/hooks/remote/useDevices";
import { deviceStatusView } from "@shigomori/ui/lib/deviceStatus.ts";
import { outdatedNote } from "@shigomori/ui/lib/outdatedCopy.ts";
import type { Device } from "@/lib/remote/devices";
import { UpdateOlder } from "./UpdateOlder";
import { NotSharingView } from "@shigomori/ui/views/remote/NotSharingView.tsx";
import {
  OpenDevicesButtonView,
  RemoteScopeFrameView,
  ScopeBannerView,
  UnreachableBannerView,
  UnreachableDeviceView,
} from "@shigomori/ui/views/remote/RemoteScopeView.tsx";

function RemoteScopeGate({
  deviceId,
  Page,
}: {
  deviceId: string;
  Page: ComponentType;
}) {
  const reach = useDeviceReach(deviceId);
  return (
    <DeviceScope deviceId={deviceId} absent={<AbsentDevice reach={reach} />}>
      <RemoteScopeFrameView
        banner={
          reach.kind !== "live" ? (
            <UnreachableBannerView
              label={unreachableLabel(reach.device)}
              action={<AbsentAction device={reach.device} />}
            />
          ) : (
            "outdated" in reach.device.status && (
              <ScopeBannerView action={<UpdateOlder device={reach.device} />}>
                {outdatedNote(reach.device.label, reach.device.status)}
              </ScopeBannerView>
            )
          )
        }
      >
        <Page />
      </RemoteScopeFrameView>
    </DeviceScope>
  );
}

function AbsentDevice({ reach }: { reach: DeviceReach }) {
  if (reach.kind === "notSharing") {
    return (
      <NotSharingView
        label={reach.device.label}
        action={<OpenDevicesButton />}
      />
    );
  }
  if (reach.kind === "gone") return <UnknownDevice />;
  return (
    <UnreachableDeviceView
      label={unreachableLabel(reach.device)}
      action={<AbsentAction device={reach.device} />}
    />
  );
}

function AbsentAction({ device }: { device: Device | undefined }) {
  return device !== undefined && "outdated" in device.status ? (
    <UpdateOlder device={device} />
  ) : (
    <OpenDevicesButton />
  );
}

function unreachableLabel(device: Device | undefined, signedIn = true): string {
  if (device === undefined) {
    return signedIn
      ? "This device isn't in the account's registry."
      : "Sign in to reach this account's devices.";
  }
  if (device.status.phase === "blocked")
    return `Can't connect: ${device.status.message}.`;
  if (device.status.phase === "outdated")
    return outdatedNote(device.label, device.status);
  return `${device.label} is ${deviceStatusView(device.status).label.toLowerCase()}.`;
}

function UnknownDevice() {
  const status = useAccountStatus();
  const devices = useAccountDevices();
  if (status.isPending || devices.isPending) return null;
  return (
    <UnreachableDeviceView
      label={unreachableLabel(undefined, status.data?.signedIn === true)}
      action={<OpenDevicesButton />}
    />
  );
}

function OpenDevicesButton() {
  const hasLocalHost = useHasLocalHost();
  const navigate = useNavigate();
  return (
    <OpenDevicesButtonView
      desktop={hasLocalHost}
      onClick={() => void navigate({ to: "/account" })}
    />
  );
}

export function withDeviceScope(
  Page: ComponentType & { preload?: () => Promise<unknown> },
): () => ReactElement {
  const DeviceScoped = () => {
    const { deviceId } = useParams({ strict: false }) as { deviceId: string };
    const localDeviceId = useApi().deviceId;
    if (deviceId === localDeviceId) return <Page />;
    // Key by deviceId so page state resets when switching between peer routes.
    return <RemoteScopeGate key={deviceId} deviceId={deviceId} Page={Page} />;
  };
  return Object.assign(DeviceScoped, { preload: Page.preload });
}
