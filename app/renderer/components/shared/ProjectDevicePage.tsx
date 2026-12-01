import { useState, type ReactNode } from "react";
import { DeviceChip } from "@/components/shared/DeviceChip";
import { CenteredMessage } from "@shigomori/ui/primitives/centered-message.tsx";
import { isHolder, useDeviceTargets } from "@/components/shared/deviceTargets";
import {
  useProjectNav,
  useRoutedProject,
  type ProjectPage,
} from "@/hooks/projects/useProjectNav";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useRemoteDeviceLabel } from "@/hooks/remote/useDevices";
import type { Project } from "@shigomori/contracts/schemas";
import {
  DeviceTabPanel,
  usePickedDevice,
  type DeviceTab,
} from "@/components/shared/DeviceTabs";
import {
  ALL_DEVICES_TAB_ID,
  DeviceTabBarView,
} from "@shigomori/ui/views/shared/DeviceTabBarView.tsx";
import { ProjectDevicePageView } from "@shigomori/ui/views/shared/ProjectDevicePageView.tsx";

export function ProjectDevicePage({
  title,
  parent,
  renderAllDevices,
  devicesLocked = false,
  unsaved = false,
  children,
}: {
  title: string;
  parent?: { label: string; page: ProjectPage };
  renderAllDevices?: (project: Project) => ReactNode;
  devicesLocked?: boolean;
  unsaved?: boolean;
  children: (
    project: Project,
    tab: DeviceTab | undefined,
    locked: boolean,
  ) => ReactNode;
}) {
  const scope = useHostScope();
  const { toProjectPage } = useProjectNav();
  const { project, isLoading } = useRoutedProject();
  const holders = useDeviceTargets(project).filter(isHolder);
  const [picked, pick] = usePickedDevice(holders, scope.deviceId);
  const [allDevicesPicked, setAllDevicesPicked] = useState(false);
  const { canCommand } = useCommandAccess();
  const scopedLabel = useRemoteDeviceLabel(scope.deviceId);

  const tabbed = holders.length > 1 && picked !== undefined;
  const locked = tabbed && devicesLocked;
  if (locked && !allDevicesPicked) setAllDevicesPicked(true);

  if (!project) {
    return isLoading ? null : (
      <CenteredMessage>Project not found.</CenteredMessage>
    );
  }

  // Without tabs, stay on the routed device so a missing local checkout never
  // silently swaps to a peer.
  const devicePicked = tabbed && !locked;
  const showAllDevices =
    devicePicked && renderAllDevices !== undefined && allDevicesPicked;
  const shown: DeviceTab = devicePicked
    ? picked
    : {
        deviceId: scope.deviceId,
        label: scopedLabel,
        icon: "desktop",
        isThisDevice: !scope.remote,
        status: null,
        api: scope.api,
        block: canCommand ? undefined : "no-grant",
      };

  return (
    <ProjectDevicePageView
      projectName={project.name}
      title={title}
      parent={
        parent && {
          label: parent.label,
          onOpen: () =>
            toProjectPage(
              parent.page,
              devicePicked ? picked.project.id : project.id,
              shown.deviceId,
            ),
        }
      }
      tabs={
        tabbed ? (
          <DeviceTabBarView
            tabs={
              unsaved && devicePicked
                ? holders.map((tab) =>
                    tab.deviceId === picked.deviceId
                      ? tab
                      : {
                          ...tab,
                          disabledReason: "Save or discard your changes first",
                        },
                  )
                : holders
            }
            selectedId={allDevicesPicked ? ALL_DEVICES_TAB_ID : picked.deviceId}
            onSelect={(id) => {
              setAllDevicesPicked(id === ALL_DEVICES_TAB_ID);
              if (id !== ALL_DEVICES_TAB_ID) pick(id);
            }}
            allDevicesTab={renderAllDevices !== undefined}
            devicesDisabled={locked}
          />
        ) : undefined
      }
      terrier={project.source === "terrier"}
      chip={tabbed ? undefined : <DeviceChip />}
      showAllDevices={showAllDevices}
      body={
        <DeviceTabPanel tab={shown} subject="its copy of this project">
          {children(
            devicePicked ? picked.project : project,
            devicePicked ? picked : undefined,
            locked,
          )}
        </DeviceTabPanel>
      }
      allDevices={showAllDevices ? renderAllDevices(project) : undefined}
    />
  );
}
