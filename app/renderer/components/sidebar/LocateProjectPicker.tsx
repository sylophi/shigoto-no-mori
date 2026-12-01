import { useState, type ReactNode } from "react";
import { FolderPickerModal } from "@/components/shared/FolderPickerModal";
import {
  useRelocateProject,
  useRelocatingProject,
} from "@/hooks/projects/useProjects";
import { DeviceScope, type HostApi } from "@/hooks/remote/useHostScope";
import { getBrowseParentPath } from "@shigomori/contracts/projectPaths";
import type { Project } from "@shigomori/contracts/schemas";
import { shownFullPath } from "@shigomori/ui/lib/devicePaths.ts";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";
import type { GroupMember } from "./ProjectGroupActions";

export function useLocateProject(
  group: readonly GroupMember[],
  missing: boolean,
): {
  relocating: boolean;
  onLocate: (() => void) | undefined;
  picker: ReactNode;
} {
  const holder = group[0];
  const relocating = useRelocatingProject(
    holder?.deviceId ?? "",
    holder?.project.id ?? "",
  );
  const locateApi = missing && !relocating ? holder?.api : undefined;
  const [locating, setLocating] = useState<{ from: string | undefined }>();
  const onLocate =
    holder !== undefined && locateApi !== undefined
      ? () =>
          void locateStartFolder(locateApi, holder.project.path).then((from) =>
            setLocating({ from }),
          )
      : undefined;
  const picker = locating !== undefined &&
    holder !== undefined &&
    locateApi && (
      <DeviceScope deviceId={holder.deviceId}>
        <LocateProjectPicker
          project={holder.project}
          from={locating.from}
          onClose={() => setLocating(undefined)}
        />
      </DeviceScope>
    );
  return { relocating, onLocate, picker };
}

// The closest folder that still exists: a gone parent would open the picker on
// an error.
async function locateStartFolder(
  api: HostApi,
  path: string,
): Promise<string | undefined> {
  for (
    let dir = getBrowseParentPath(path);
    dir !== null;
    dir = getBrowseParentPath(dir)
  ) {
    // oxlint-disable-next-line no-await-in-loop -- nearest first, and the first that lists ends the walk.
    const listed = await api.run(api.fs.listDirectory({ path: dir })).then(
      () => true,
      () => false,
    );
    if (listed) return dir;
  }
  return undefined;
}

function LocateProjectPicker({
  project,
  from,
  onClose,
}: {
  project: Project;
  from: string | undefined;
  onClose: () => void;
}) {
  const relocate = useRelocateProject(project.id);
  const home = useRuntimeInfo().data?.homedir;
  const gone = shownFullPath(project.path, home);
  return (
    <FolderPickerModal
      initialPath={from}
      title={`Locate ${project.name}`}
      hint={`${gone} is gone. Pick the folder the repo is in now. Its worktrees and settings come along.`}
      onPick={(path) => {
        onClose();
        relocate.mutate(path);
      }}
      onClose={onClose}
    />
  );
}
