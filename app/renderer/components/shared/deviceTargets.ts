import type { Project } from "@shigomori/contracts/schemas";
import { useDeviceTabs, type DeviceTab } from "@/components/shared/DeviceTabs";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useLocalProjectForIdentity } from "@/hooks/remote/useLocalProjectForIdentity";
import { useRemoteProjects } from "@/hooks/remote/useRemoteForests";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import type {
  DeviceBlock,
  DeviceTarget as ViewTarget,
} from "@shigomori/ui/lib/deviceRoster.ts";

export const BLOCK_REASON: Record<DeviceBlock, string> = {
  offline: "Creating needs a live connection.",
  "no-project":
    "Its checkout's folder is missing, so there is nowhere to create.",
  "no-grant": peerReadOnlyNote("it"),
};

export type DeviceTarget = ViewTarget & Pick<DeviceTab, "api">;

export function isHolder(
  candidate: DeviceTarget,
): candidate is DeviceTarget & DeviceTab & { project: Project } {
  return candidate.project !== undefined && candidate.block !== "no-project";
}

export function quickCreateTarget(
  candidates: readonly DeviceTarget[],
  designatedId: string | undefined,
): DeviceTarget | undefined {
  const ready = candidates.filter((candidate) => candidate.block === undefined);
  return (
    ready.find((candidate) => candidate.deviceId === designatedId) ?? ready[0]
  );
}

const missing = (held: Project | undefined) =>
  held === undefined || held.pathExists === false;

function target(
  tab: DeviceTab,
  project: Project | undefined,
  block: DeviceBlock | undefined,
): DeviceTarget {
  return { ...tab, project, block };
}

export function useDeviceTargets(project: Project | undefined): DeviceTarget[] {
  const scope = useHostScope();
  const tabs = useDeviceTabs();
  const { pairs } = useRemoteProjects();
  const localMatch = useLocalProjectForIdentity(project?.identity);

  if (project === undefined) return [];
  return tabs.map((tab): DeviceTarget => {
    if (tab.isThisDevice) {
      const held = scope.remote ? localMatch : project;
      return target(tab, held, missing(held) ? "no-project" : undefined);
    }
    // A null identity means unknown repo and must never match another null
    // identity.
    const held =
      tab.deviceId === scope.deviceId
        ? project
        : project.identity == null
          ? undefined
          : pairs.find(
              (pair) =>
                pair.device.deviceId === tab.deviceId &&
                pair.project.identity === project.identity,
            )?.project;
    return target(
      tab,
      held,
      tab.block === "offline"
        ? "offline"
        : missing(held)
          ? "no-project"
          : tab.block,
    );
  });
}
