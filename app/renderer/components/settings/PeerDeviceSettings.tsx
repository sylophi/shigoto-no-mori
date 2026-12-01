import { errorMessageOf } from "@shigomori/contracts/errors";
import type { GlobalConfig } from "@shigomori/contracts/schemas";
import { EmptyPanel } from "@shigomori/ui/primitives/empty-panel.tsx";
import { ErrorBanner } from "@shigomori/ui/primitives/error-banner.tsx";
import { useGlobalConfig } from "@/hooks/config/useGlobalConfig";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { DeviceScope } from "@/hooks/remote/useHostScope";
import { deviceStatusView } from "@shigomori/ui/lib/deviceStatus.ts";
import { outdatedNote } from "@shigomori/ui/lib/outdatedCopy.ts";
import type { Device } from "@/lib/remote/devices";
import { deviceSections } from "./deviceSections";
import { HostPanels, onEveryHostTab } from "./SettingsPanel";
import type { HostTab } from "@shigomori/ui/views/settings/settingsSections.ts";
import { useDeviceSettingsForm } from "./useDeviceSettingsForm";
import {
  PeerOfflineNoteView,
  PeerReadOnlyNoteView,
  PeerSettingsLoadingView,
  PeerVersionLineView,
} from "@shigomori/ui/views/settings/PeerDeviceSettingsView.tsx";
import { VersionSection } from "./VersionSection";

export function PeerDeviceSettings({
  device,
  active,
}: {
  device: Device;
  active: HostTab | undefined;
}) {
  const { reachable } = deviceStatusView(device.status);
  return (
    <DeviceScope
      deviceId={device.deviceId}
      absent={
        <HostPanels
          deviceId={device.deviceId}
          active={active}
          sections={onEveryHostTab(<OfflineNote device={device} />)}
        />
      }
    >
      <ReachablePeerSettings
        device={device}
        offline={!reachable}
        active={active}
      />
    </DeviceScope>
  );
}

function OfflineNote({ device }: { device: Device }) {
  return (
    <PeerOfflineNoteView
      label={device.label}
      dialing={device.status.phase === "online"}
      outdated={
        device.status.phase === "outdated"
          ? outdatedNote(device.label, device.status)
          : null
      }
    />
  );
}

function PeerVersion({ device }: { device: Device }) {
  return (
    <VersionSection
      installed={device.appVersion}
      version={<PeerVersionLineView appVersion={device.appVersion} />}
    />
  );
}

function ReachablePeerSettings({
  device,
  offline,
  active,
}: {
  device: Device;
  offline: boolean;
  active: HostTab | undefined;
}) {
  const { data: config, isError, error } = useGlobalConfig();

  // Never seed from defaults, which would overwrite the peer's settings on
  // save. Gate on data presence only so a later socket error does not unmount
  // unsaved edits.
  if (config === undefined) {
    const status = offline ? (
      <OfflineNote device={device} />
    ) : isError ? (
      <EmptyPanel>
        Couldn&apos;t load this device&apos;s settings: {errorMessageOf(error)}.
      </EmptyPanel>
    ) : (
      <PeerSettingsLoadingView />
    );
    return (
      <HostPanels
        deviceId={device.deviceId}
        active={active}
        sections={{
          ...onEveryHostTab(status),
          general: (
            <>
              {!offline && <PeerVersion device={device} />}
              {status}
            </>
          ),
        }}
      />
    );
  }
  return (
    <PeerSettingsForm
      device={device}
      initialConfig={config}
      offline={offline}
      active={active}
    />
  );
}

function PeerSettingsForm({
  device,
  initialConfig,
  offline,
  active,
}: {
  device: Device;
  initialConfig: GlobalConfig;
  offline: boolean;
  active: HostTab | undefined;
}) {
  const access = useCommandAccess();
  const readOnly = !access.canCommand;
  const { form, setForm, saveError } = useDeviceSettingsForm(
    device.deviceId,
    initialConfig,
  );

  return (
    <HostPanels
      deviceId={device.deviceId}
      active={active}
      sections={
        offline
          ? onEveryHostTab(<OfflineNote device={device} />)
          : deviceSections({
              form,
              setForm,
              version: <PeerVersion device={device} />,
              // Require confirmed access.granted since these sections fetch on
              // mount.
              commands: access.granted,
              readOnly,
              note: readOnly && <PeerReadOnlyNoteView label={device.label} />,
              saveError: saveError && (
                <ErrorBanner
                  message={saveError.message}
                  title="Couldn't save the device's settings"
                />
              ),
            })
      }
    />
  );
}
