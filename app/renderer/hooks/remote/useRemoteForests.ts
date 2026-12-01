import type { ForestItem } from "@shigomori/ui/lib/forest.ts";
import { useQueries } from "@tanstack/react-query";
import type { Project } from "@shigomori/contracts/schemas";
import { shigomoriConfigQueryOptions } from "@/hooks/config/useShigomoriConfig";
import { showPrimaryInInbox } from "@shigomori/ui/lib/showPrimaryInInbox.ts";
import {
  pullRequestsKey,
  somePullRequestsAtom,
} from "@/hooks/projects/useProjectPullRequests";
import { projectsAtom } from "@/hooks/projects/useProjects";
import { deviceStatusView } from "@shigomori/ui/lib/deviceStatus.ts";
import { type Device, isLive, liveApi } from "@/lib/remote/devices";
import { combineFanOut } from "@/hooks/remote/hostForestScope";
import {
  someWorktreesAtom,
  worktreeListKey,
} from "@/hooks/worktrees/useWorktrees";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { hostSessionAtom } from "@/lib/runtime/atoms";
import { useApi } from "@/lib/runtime/pageApi";
import { useViews, viewsOf } from "@/lib/runtime/viewHooks";
import { useDevices, usePeers } from "./useDevices";

const peersProjectsAtom = viewsOf((deviceId) => projectsAtom(deviceId));

const hadSessionAtom = Atom.family((joined: string) =>
  Atom.readable((get) =>
    joined === ""
      ? []
      : joined
          .split(SEPARATOR)
          .filter((deviceId) => get(hostSessionAtom(deviceId)) > 0),
  ),
);
const SEPARATOR = "\u0001";

// Keep reading views for any device that had a session so offline peers keep
// their last-known rows.
export function useViewsWanted(
  deviceIds: readonly string[],
): (deviceId: string) => boolean {
  const live = new Set(
    useDevices()
      .filter(isLive)
      .map((device) => device.deviceId),
  );
  const had = new Set(useAtomValue(hadSessionAtom(deviceIds.join(SEPARATOR))));
  return (deviceId) => live.has(deviceId) || had.has(deviceId);
}

export interface RemoteForests {
  items: ForestItem[];
  loading: boolean;
  devicesFailed: readonly string[];
  listingsFailed: number;
}

export interface RemoteForestsOptions {
  // Only fetch per-project config when the inbox is shown to avoid fan-out
  // reads at boot.
  inboxFacts?: boolean;
}

export interface RemoteProjectPair {
  device: Device;
  project: Project;
}

export function useRemoteProjects(): {
  pairs: RemoteProjectPair[];
  loading: boolean;
  failed: readonly string[];
} {
  const devices = usePeers().filter(
    (device) => device.status.phase !== "notSharing",
  );
  const wanted = useViewsWanted(devices.map((device) => device.deviceId));
  const projectViews = useViews(
    peersProjectsAtom,
    devices.map((device) => (wanted(device.deviceId) ? device.deviceId : null)),
  );
  return {
    pairs: devices.flatMap((device, index) =>
      (projectViews[index]?.data ?? [])
        .filter((project) => project.pathExists !== false)
        .map((project) => ({ device, project })),
    ),
    loading: projectViews.some((view) => view.isLoading),
    failed: devices
      .filter((_, index) => projectViews[index]?.error != null)
      .map((device) => device.label),
  };
}

export function useRemoteForests(
  options: RemoteForestsOptions = {},
): RemoteForests {
  const page = useApi();
  const { inboxFacts = false } = options;
  const { pairs, loading: projectsLoading, failed } = useRemoteProjects();
  const worktreeQueries = useViews(
    someWorktreesAtom,
    pairs.map(({ device, project }) =>
      worktreeListKey(device.deviceId, project.id),
    ),
  );
  const pullRequestQueries = useViews(
    somePullRequestsAtom,
    pairs.map(({ device, project }) =>
      pullRequestsKey(device.deviceId, project.id),
    ),
  );
  const configQueries = useQueries({
    queries: pairs.map(({ device, project }) => ({
      ...shigomoriConfigQueryOptions(project.id, {
        deviceId: device.deviceId,
        api: liveApi(page, device),
      }),
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnMount: false,
      meta: { silentError: true },
      ...(inboxFacts ? {} : { enabled: false }),
    })),
    combine: combineFanOut,
  });
  return {
    items: pairs.map(({ device, project }, index) => {
      const { reachable, tone } = deviceStatusView(device.status);
      return {
        device: {
          deviceId: device.deviceId,
          label: device.label,
          icon: device.icon,
          tone,
          reachable,
          isThisDevice: false,
        },
        project,
        worktrees: worktreeQueries[index]?.data ?? [],
        listing: "ready",
        pullRequests: pullRequestQueries[index]?.data ?? {},
        showPrimaryInInbox: showPrimaryInInbox(configQueries[index]?.data),
      };
    }),
    loading:
      projectsLoading || worktreeQueries.some((query) => query.isLoading),
    devicesFailed: failed,
    listingsFailed: worktreeQueries.filter((query) => query.error != null)
      .length,
  };
}
