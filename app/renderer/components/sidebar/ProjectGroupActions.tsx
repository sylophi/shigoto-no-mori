import { useState } from "react";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@shigomori/ui/primitives/dropdown-menu.tsx";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import { useLocalDevice } from "@/hooks/account/useAccount";
import { DeviceMenuRowView } from "@shigomori/ui/views/sidebar/DeviceMenuRowView.tsx";
import { useCommandableApi } from "@/hooks/remote/useCommandAccess";
import { useSetProjectPinned } from "@/hooks/sharedSettings/usePinnedProjects";
import { useQuickCreateDeviceId } from "@/hooks/sharedSettings/useQuickCreateDevice";
import { DeviceScope, type HostApi } from "@/hooks/remote/useHostScope";
import type { Project } from "@shigomori/contracts/schemas";
import { AddToDeviceSubmenu } from "./AddToDeviceSubmenu";
import { WorktreeSortSubmenu } from "./SidebarToolbar";
import {
  ProjectCreateMenuItems,
  ProjectPageMenuItems,
  ProjectRemoveMenuItem,
  useProjectMenuRemoveArm,
  type ProjectMenuRemoveArm,
} from "./ProjectMenuItems";
import { ProjectFolderSubmenu } from "./ProjectFolder";
import { QuickCreateButton } from "./QuickCreateButton";
import { ProjectActionsView } from "@shigomori/ui/views/sidebar/ProjectActionsView.tsx";
import type { RemoteProjectMember } from "@shigomori/ui/views/sidebar/sidebarRow.ts";
import { useApi } from "@/lib/runtime/pageApi";

export interface GroupMember {
  deviceId: string;
  deviceLabel: string;
  deviceIcon: DeviceIcon;
  project: Project;
  api: HostApi | undefined;
  isThisDevice: boolean;
}

export type LiveMember = GroupMember & { api: HostApi };

function useGroupMembers(
  peers: readonly RemoteProjectMember[],
  localProject: Project | undefined,
): GroupMember[] {
  const page = useApi();
  const localDeviceId = page.deviceId;
  const local = useLocalDevice();
  const commandableApi = useCommandableApi();
  const apis = peers.map((member) => commandableApi(member.device.deviceId));
  return [
    ...(localProject === undefined
      ? []
      : [
          {
            deviceId: localDeviceId,
            deviceLabel: local.name,
            deviceIcon: local.icon,
            project: localProject,
            api: page,
            isThisDevice: true,
          },
        ]),
    ...peers.map(({ device, project }, i) => ({
      deviceId: device.deviceId,
      deviceLabel: device.label,
      deviceIcon: device.icon,
      project,
      api: apis[i],
      isThisDevice: false,
    })),
  ];
}

// Keep the last live device id while peers sleep so the cached icon query key
// stays stable.
function useIconMember(
  group: readonly GroupMember[],
  local: boolean,
): GroupMember | undefined {
  const live = local
    ? undefined
    : group.find((member) => member.api !== undefined);
  const [lastLiveId, setLastLiveId] = useState(live?.deviceId);
  if (live !== undefined && live.deviceId !== lastLiveId) {
    setLastLiveId(live.deviceId);
  }
  if (local) return undefined;
  return (
    live ?? group.find((member) => member.deviceId === lastLiveId) ?? group[0]
  );
}

export interface ProjectGroupIcon {
  projectId: string;
  deviceId: string | undefined;
}

export function useProjectGroup({
  project,
  local,
  members,
}: {
  project: Project;
  local: boolean;
  members: readonly RemoteProjectMember[];
}): {
  group: GroupMember[];
  icon: ProjectGroupIcon;
} {
  const group = useGroupMembers(members, local ? project : undefined);
  const iconMember = useIconMember(group, local);
  return {
    group,
    icon: {
      projectId: iconMember?.project.id ?? project.id,
      deviceId: iconMember?.deviceId,
    },
  };
}

export function useGroupCreator(
  members: readonly GroupMember[],
  identity: string | null | undefined,
): LiveMember | undefined {
  const designatedId = useQuickCreateDeviceId(identity);
  const canCreate = members.filter(
    (member): member is LiveMember =>
      member.api !== undefined && member.project.pathExists !== false,
  );
  return (
    canCreate.find((member) => member.deviceId === designatedId) ?? canCreate[0]
  );
}

interface ProjectGroupActionsProps {
  name: string;
  identity: string | null | undefined;
  groupKey: string;
  pinned: boolean;
  folder: string | null;
  folders: readonly string[];
  members: readonly GroupMember[];
  isHovered: boolean;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  onLocate?: () => void;
  sortsWorktrees?: boolean;
}

export function ProjectGroupActions({
  name,
  identity,
  groupKey,
  pinned,
  folder,
  folders,
  members,
  isHovered,
  triggerRef,
  onLocate,
  sortsWorktrees = false,
}: ProjectGroupActionsProps) {
  const creator = useGroupCreator(members, identity);
  const setPinned = useSetProjectPinned(groupKey);
  const primary = members.find((member) => member.isThisDevice) ?? creator;
  const { removeArm, onOpenChange } = useProjectMenuRemoveArm();
  const spansDevices = members.length > 1;
  if (primary === undefined) return null;

  return (
    <ProjectActionsView
      name={name}
      isHovered={isHovered}
      triggerRef={triggerRef}
      onOpenChange={onOpenChange}
      quickCreate={
        creator !== undefined && (
          <DeviceScope deviceId={creator.deviceId}>
            <QuickCreateButton
              project={creator.project}
              isHovered={isHovered}
              deviceLabel={spansDevices ? creator.deviceLabel : undefined}
            />
          </DeviceScope>
        )
      }
      menu={
        <>
          {creator !== undefined && (
            <DeviceScope deviceId={creator.deviceId}>
              <ProjectCreateMenuItems project={creator.project} />
            </DeviceScope>
          )}
          {onLocate !== undefined && (
            <>
              <DropdownMenuItem onClick={onLocate}>Locate…</DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onClick={() => setPinned(!pinned)}>
            {pinned ? "Unpin" : "Pin"}
          </DropdownMenuItem>
          <ProjectFolderSubmenu
            groupKey={groupKey}
            folder={folder}
            folders={folders}
          />
          {sortsWorktrees && <WorktreeSortSubmenu groupKey={groupKey} />}
          <AddToDeviceSubmenu members={members} onOpenChange={onOpenChange} />
          <DeviceScope deviceId={primary.deviceId}>
            <ProjectPageMenuItems project={primary.project} />
            {!spansDevices && (
              <>
                <ProjectRemoveMenuItem
                  project={primary.project}
                  removeArm={removeArm}
                />
                <ProjectRemoveMenuItem
                  project={primary.project}
                  removeArm={removeArm}
                  deleteFiles
                />
              </>
            )}
          </DeviceScope>
          {spansDevices && (
            <>
              <RemoveSubmenu
                members={members}
                removeArm={removeArm}
                onOpenChange={onOpenChange}
              />
              <RemoveSubmenu
                members={members}
                removeArm={removeArm}
                onOpenChange={onOpenChange}
                deleteFiles
              />
            </>
          )}
        </>
      }
    />
  );
}

function RemoveSubmenu({
  members,
  removeArm,
  onOpenChange,
  deleteFiles = false,
}: {
  members: readonly GroupMember[];
  removeArm: ProjectMenuRemoveArm;
  onOpenChange: (open: boolean) => void;
  deleteFiles?: boolean;
}) {
  return (
    <DropdownMenuSub onOpenChange={onOpenChange}>
      <DropdownMenuSubTrigger variant="destructive">
        {deleteFiles ? "Delete from disk" : "Unregister"}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {members.map((member) =>
          member.api === undefined ? (
            <DropdownMenuItem
              key={member.deviceId}
              variant="destructive"
              disabled
            >
              <DeviceMenuRowView
                icon={member.deviceIcon}
                label={member.deviceLabel}
              />
            </DropdownMenuItem>
          ) : (
            <DeviceScope key={member.deviceId} deviceId={member.deviceId}>
              <ProjectRemoveMenuItem
                project={member.project}
                removeArm={removeArm}
                deleteFiles={deleteFiles}
                device={{
                  id: member.deviceId,
                  label: member.deviceLabel,
                  icon: member.deviceIcon,
                }}
              />
            </DeviceScope>
          ),
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
