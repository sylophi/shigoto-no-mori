import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SyncCloneInto } from "@shigomori/contracts/modules/sync";
import type {
  CloneDestination,
  LandingTarget,
} from "@shigomori/ui/views/worktreeDetail/flow/pullSteps.ts";
import type { Project } from "@shigomori/contracts/schemas";
import { cloneIntoOf, moveCloneParent } from "@shared/cloneDestination";
import { FolderPickerModal } from "@/components/shared/FolderPickerModal";
import { useDeviceProjects } from "@/hooks/projects/useProjects";
import { useDeviceReach } from "@/hooks/remote/useDevices";
import {
  DestinationScope,
  useDestinationScope,
  useHostScope,
} from "@/hooks/remote/useHostScope";
import { runtimeInfoQueryOptions } from "@/hooks/system/useRuntimeInfo";
import { gatedHostReadMeta } from "@/lib/queryClientOptions";
import { ensureTrailingSep, tildify } from "@shigomori/contracts/projectPaths";
import { shownPath } from "@shigomori/ui/lib/devicePaths.ts";

export function useCloneDestination(
  sourceProject: Project,
  enabled: boolean,
  submitted: { cloneInto?: SyncCloneInto } | undefined,
): CloneDestination {
  const destination = useDestinationScope();
  const sourceRuntimeRead = useQuery(
    runtimeInfoQueryOptions(useHostScope(), enabled),
  );
  const destinationRuntimeRead = useQuery(
    runtimeInfoQueryOptions(destination, enabled),
  );
  const destinationProjectsRead = useDeviceProjects(
    destination.deviceId,
    enabled && destination.hasHost,
  );
  const sourceRuntime = sourceRuntimeRead.data;
  const destinationRuntime = destinationRuntimeRead.data;
  const destinationProjects = destinationProjectsRead.data;
  const destinationReach = useDeviceReach(destination.deviceId).kind;
  const [picked, setPicked] = useState<{
    deviceId: string;
    parent: string;
  } | null>(null);

  const destinationHome = destinationRuntime?.homedir ?? null;
  const ran = submitted?.cloneInto;
  const named =
    (ran === undefined ? null : ensureTrailingSep(ran.parentDir)) ??
    (picked?.deviceId === destination.deviceId ? picked.parent : null);
  const settled =
    !sourceRuntimeRead.isPending &&
    ((destinationReach !== "this" && destinationReach !== "live") ||
      (!destinationRuntimeRead.isPending &&
        !destinationProjectsRead.isPending));
  const parent =
    named ??
    (enabled
      ? moveCloneParent({
          sourcePath: sourceProject.path,
          sourceHome: sourceRuntime?.homedir,
          destinationHome,
          destinationProjects: destinationProjects ?? [],
        })
      : "~/");
  const ready = named !== null || settled;
  const cloneInto = cloneIntoOf(parent, sourceProject.path);
  const identity = sourceProject.identity ?? null;
  const { data: found } = useQuery({
    queryKey: destination.keys.cloneDestination(
      parent,
      cloneInto.name,
      identity,
    ),
    queryFn: ({ signal }) =>
      destination.api.run(
        destination.api.sync.cloneDestination({ cloneInto, identity }),
        { signal },
      ),
    enabled: enabled && ready && submitted === undefined && destination.hasHost,
    meta: gatedHostReadMeta(
      destination.remote,
      "Couldn't check the clone's folder",
    ),
  });
  return {
    projectName: sourceProject.name,
    cloneInto,
    dest: shownPath(`${parent}${cloneInto.name}`, destinationHome),
    ready,
    found,
    setParent: (chosen) =>
      setPicked({
        deviceId: destination.deviceId,
        parent: ensureTrailingSep(tildify(chosen, destinationHome)),
      }),
  };
}

export function useLandingTarget({
  localProject,
  sourceProject,
  unpicked,
  submitted,
}: {
  localProject: Project | undefined;
  sourceProject: Project;
  unpicked: boolean;
  submitted: { cloneInto?: SyncCloneInto } | undefined;
}): LandingTarget | null {
  // Read cloning from submitted input once started, because cloning registers
  // the project mid-run.
  const cloning =
    submitted === undefined
      ? !unpicked && localProject === undefined
      : submitted.cloneInto !== undefined;
  const clone = useCloneDestination(sourceProject, cloning, submitted);
  if (cloning) return { clone };
  return localProject === undefined ? null : { project: localProject };
}

export function CloneFolderPicker({
  clone,
  onClose,
}: {
  clone: CloneDestination;
  onClose: () => void;
}) {
  return (
    <DestinationScope>
      <FolderPickerModal
        initialPath={clone.cloneInto.parentDir}
        title="Clone into"
        hint={`${clone.projectName} becomes a new folder inside the one you pick.`}
        onPick={(chosen) => {
          clone.setParent(chosen);
          onClose();
        }}
        onClose={onClose}
      />
    </DestinationScope>
  );
}
