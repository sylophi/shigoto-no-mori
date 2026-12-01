import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import { DeviceMenuRowView } from "@shigomori/ui/views/sidebar/DeviceMenuRowView.tsx";
import {
  DropdownMenuArmedLabel,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@shigomori/ui/primitives/dropdown-menu.tsx";
import {
  CONFIRM_QUICK_MS,
  useConfirmTwiceKeyed,
} from "@/hooks/ui/useConfirmTwice";
import { useQuickCreateWorktree } from "@/hooks/worktrees/useQuickCreateWorktree";
import {
  useProjectNav,
  type ProjectPage,
} from "@/hooks/projects/useProjectNav";
import { useRemoveProject } from "@/hooks/projects/useProjects";
import type { Project } from "@shigomori/contracts/schemas";

interface ProjectMenuItemsProps {
  project: Project;
  removeArm: ProjectMenuRemoveArm;
}

export type ProjectMenuRemoveArm = ReturnType<typeof useConfirmTwiceKeyed>;

// The host clears the arm the instant the menu closes: the popup unmounts only
// after its exit animation, and a reopen inside it would find the item still
// armed. Keyed, so a menu with several removes holds one arm and never two
// half-confirmed.
export function useProjectMenuRemoveArm() {
  const removeArm = useConfirmTwiceKeyed(CONFIRM_QUICK_MS);
  const onOpenChange = (open: boolean) => {
    if (!open) removeArm.reset();
  };
  return { removeArm, onOpenChange };
}

// Its own component, so a header spanning devices can mount it under the device
// its + creates on.
export function ProjectCreateMenuItems({ project }: { project: Project }) {
  const {
    quickCreate,
    openCreateForm,
    isPending: creating,
  } = useQuickCreateWorktree();

  return (
    <>
      <DropdownMenuItem
        disabled={creating}
        onClick={() => void quickCreate(project.id)}
      >
        Quick create
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => openCreateForm(project.id)}>
        New worktree from…
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  );
}

export function ProjectPageMenuItems({ project }: { project: Project }) {
  const { toProjectPage } = useProjectNav();
  if (project.pathExists === false) return null;

  const goTo = (page: ProjectPage) => toProjectPage(page, project.id);

  return (
    <>
      <DropdownMenuItem onClick={() => goTo("convertExternal")}>
        Convert external worktrees
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => goTo("branches")}>
        Manage branches
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => goTo("configure")}>
        Configure
      </DropdownMenuItem>
    </>
  );
}

export function ProjectRemoveMenuItem({
  project,
  removeArm,
  device,
  deleteFiles = false,
}: ProjectMenuItemsProps & {
  device?: { id: string; label: string; icon: DeviceIcon };
  deleteFiles?: boolean;
}) {
  const armKey = `${deleteFiles ? "delete:" : ""}${device?.id ?? ""}`;
  const deviceRow = device && (
    <DeviceMenuRowView icon={device.icon} label={device.label} />
  );
  const removeProject = useRemoveProject(deleteFiles);
  const armed = removeArm.armedKey === armKey;
  if (deleteFiles && project.pathExists === false) return null;
  return (
    <DropdownMenuItem
      variant="destructive"
      closeOnClick={armed}
      onClick={(event) => {
        if (!armed) event.preventDefault();
        removeArm.trigger(armKey, () => removeProject.mutate(project.id));
      }}
    >
      <DropdownMenuArmedLabel
        armed={armed}
        label={deviceRow ?? (deleteFiles ? "Delete from disk" : "Unregister")}
        armedLabel="Click again to confirm"
      />
    </DropdownMenuItem>
  );
}
