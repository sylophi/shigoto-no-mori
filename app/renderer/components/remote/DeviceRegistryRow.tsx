import { useState } from "react";
import type { TunnelState } from "@shigomori/contracts/modules/hub";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import type { CommandAccess } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { useCanForwardPorts } from "@/hooks/remote/usePortForwards";
import { usePeer } from "@/hooks/remote/useDevices";
import { outdatedNote } from "@shigomori/ui/lib/outdatedCopy.ts";
import { UpdateOlder } from "./UpdateOlder";
import {
  CONFIRM_DESTRUCTIVE_MS,
  useConfirmTwice,
} from "@/hooks/ui/useConfirmTwice";
import { useSharing } from "@/hooks/account/useSharing";
import { AcceptCommandsToggle } from "./AcceptCommandsToggle";
import { DeviceHosts } from "./DeviceHosts";
import { DeviceIconPicker } from "./DeviceIconPicker";
import { DeviceNameField } from "./DeviceNameField";
import {
  deviceRowLabels,
  DeviceRegistryRowView,
  ExposureSwitchesView,
  type RowDevice,
} from "@shigomori/ui/views/remote/DeviceRegistryRowView.tsx";
import { KeepReachableToggle } from "./KeepReachableToggle";
import { PortForwardSection } from "./PortForwardSection";
import { ShareDataToggle } from "./ShareDataToggle";
import type { HostChip } from "@shigomori/ui/views/remote/DeviceHostsView.tsx";
import type { DeviceRowStatus } from "@shigomori/ui/views/remote/deviceRegistryStatus.ts";

export function DeviceRegistryRow({
  device,
  isThisDevice,
  name,
  icon,
  showId,
  status,
  appVersion,
  chips,
  chipsLoading,
  onRevokeDevice,
  revokePending,
  tunnel,
  access,
}: {
  device: RowDevice;
  isThisDevice: boolean;
  name: string;
  icon: DeviceIcon;
  showId: boolean;
  status: DeviceRowStatus;
  appVersion: string;
  chips: readonly HostChip[];
  chipsLoading: boolean;
  onRevokeDevice: () => void;
  revokePending: boolean;
  tunnel: TunnelState | undefined;
  access: CommandAccess;
}) {
  const canForwardPorts = useCanForwardPorts();
  const peer = usePeer(device.deviceId);
  const revoke = useConfirmTwice(CONFIRM_DESTRUCTIVE_MS);
  const [renaming, setRenaming] = useState(false);
  const { traits, controlLabel } = deviceRowLabels({
    device,
    isThisDevice,
    name,
    showId,
  });
  return (
    <DeviceRegistryRowView
      device={device}
      isThisDevice={isThisDevice}
      name={name}
      showId={showId}
      status={status}
      appVersion={appVersion}
      tunnel={tunnel}
      access={access}
      renaming={renaming}
      // Outlives the arming while the removal is in flight, so the row shows
      // "Removing…".
      confirming={revoke.armed || revokePending}
      revokePending={revokePending}
      onRename={() => setRenaming(true)}
      onRemove={() => revoke.trigger(onRevokeDevice)}
      onCancelRemove={revoke.reset}
      outdated={
        peer !== undefined && "outdated" in peer.status
          ? {
              note: outdatedNote(name, peer.status),
              update: <UpdateOlder device={peer} />,
            }
          : null
      }
      iconPicker={
        <DeviceIconPicker
          deviceId={device.deviceId}
          isThisDevice={isThisDevice}
          icon={icon}
          tone={status.tone}
          label={controlLabel}
        />
      }
      nameField={
        <DeviceNameField
          deviceId={device.deviceId}
          deviceName={name}
          label={controlLabel}
          editing={renaming}
          onEditingChange={setRenaming}
          className="text-base"
        />
      }
      hosts={
        <DeviceHosts
          deviceId={device.deviceId}
          chips={chips}
          loading={chipsLoading}
          cached={!isThisDevice && !status.reachable}
        />
      }
      exposure={
        isThisDevice
          ? // A browser exposes nothing to the account's other devices.
            traits.exposable && <ExposureSwitches />
          : // Forwarding binds a real listener on THIS machine, so it is
            // app-only.
            canForwardPorts &&
            traits.exposable && (
              <PortForwardSection
                deviceId={device.deviceId}
                canStart={access.granted}
              />
            )
      }
    />
  );
}

function ExposureSwitches() {
  const sharing = useSharing().data !== false;
  return (
    <ExposureSwitchesView>
      <ShareDataToggle />
      {sharing && <AcceptCommandsToggle />}
      <KeepReachableToggle />
    </ExposureSwitchesView>
  );
}
