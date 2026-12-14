import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBrowseState } from "@/components/addProject/useBrowseState";
import {
  usePathPickerKeys,
  usePickFolderNatively,
} from "@/components/shared/pathPickerInput";
import {
  useProjects,
  useRelocateProject,
  useRelocatingProject,
} from "@/hooks/projects/useProjects";
import { useDeviceReach } from "@/hooks/remote/useDevices";
import {
  DeviceScope,
  useHostScope,
  type HostApi,
} from "@/hooks/remote/useHostScope";
import { fsIsGitRepoQueryOptions } from "@/hooks/fs/useFsIsGitRepo";
import { hostRead } from "@/lib/queryKeys";
import { throughCancel } from "@/lib/queryClientOptions";
import {
  ensureTrailingSep,
  getBrowseParentPath,
} from "@shigomori/contracts/projectPaths";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { LocateProjectView } from "@shigomori/ui/views/sidebar/LocateProjectView.tsx";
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
  const scope = useHostScope();
  const queryClient = useQueryClient();
  const relocate = useRelocateProject(project.id);
  const home = useRuntimeInfo().data?.homedir;
  const reach = useDeviceReach(scope.deviceId).kind;
  const browsable = reach === "this" || reach === "live";
  const { data: projects = [] } = useProjects();
  const title = `Locate ${project.name}`;
  // The trailing separator lists the folder at once rather than filter by its
  // basename.
  const seed = from ? ensureTrailingSep(from) : "~/";
  const [query, setQuery] = useState(seed);
  const [highlighted, setHighlighted] = useState("");
  const browse = useBrowseState({
    query,
    setQuery,
    setHighlighted,
    enabled: browsable,
  });
  const { listing, leafFilter, canBrowseUp } = browse;

  const { data: found, isLoading: looking } = useQuery({
    ...hostRead(scope, "projects", "whereabouts", { projectId: project.id }),
    enabled: browsable,
    // Searched afresh on each open.
    gcTime: 0,
    meta: { silentError: true },
  });
  // Typed as the likeliest one, so ↩ takes it, unless typing started first.
  const [jumped, setJumped] = useState(false);
  if (found !== undefined && !jumped) {
    setJumped(true);
    const [likeliest] = found;
    if (likeliest !== undefined && query === seed) setQuery(likeliest);
  }

  const listedDir = listing ? ensureTrailingSep(listing.path) : null;
  const namesIn = (paths: Iterable<string>) =>
    new Set(
      listedDir === null
        ? []
        : [...paths]
            .filter((path) => getBrowseParentPath(path) === listedDir)
            .map((path) => path.slice(listedDir.length)),
    );

  const gone = shownFullPath(project.path, home);
  const hint = `${gone} is gone. Pick the folder the repo is in now. Its worktrees and settings come along.`;

  const locate = (path: string) => {
    onClose();
    relocate.mutate(path);
  };

  // Asks now if the debounced probe has not settled yet.
  const confirm = async () => {
    const target = browse.submitTarget;
    const isRepo = browse.targetSettled
      ? browse.targetIsGitRepo
      : await throughCancel(() =>
          queryClient.ensureQueryData(fsIsGitRepoQueryOptions(target, scope)),
        ).catch(() => false);
    if (isRepo) locate(target);
  };

  const { onInputKeyDown, confirmKeys } = usePathPickerKeys({
    query,
    highlighted,
    canBrowseUp,
    leafFilter,
    browseUp: browse.browseUp,
    onConfirm: () => void confirm(),
    onClose,
  });
  const pickFolder = usePickFolderNatively();
  const pickViaDialog = async () => {
    const picked = await pickFolder({
      title,
      buttonLabel: "Locate",
      message: hint,
      defaultPath: listing?.path,
    });
    if (picked) locate(picked);
  };

  return (
    // The input's handler owns Escape so it can also exit typeahead.
    <ModalShell label={title} onClose={onClose} closeOnEscape={false}>
      <LocateProjectView
        title={title}
        hint={looking ? `${gone} is gone. Looking for it…` : hint}
        query={query}
        onQuery={setQuery}
        onInputKeyDown={onInputKeyDown}
        highlighted={highlighted}
        onHighlight={setHighlighted}
        browse={browse}
        browsable={browsable}
        canBrowseUp={canBrowseUp}
        registeredNames={namesIn(projects.map((entry) => entry.path))}
        matchNames={namesIn(found ?? [])}
        onLocate={locate}
        onPickFolder={scope.remote ? undefined : () => void pickViaDialog()}
        confirmKeys={confirmKeys}
      />
    </ModalShell>
  );
}
