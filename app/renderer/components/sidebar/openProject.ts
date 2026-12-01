import { useEffect } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import type { Project } from "@shigomori/contracts/schemas";
import {
  type ForestItem,
  groupKeyOf,
  projectGroupKey,
} from "@shigomori/ui/lib/forest.ts";
import { useApi } from "@/lib/runtime/pageApi";
import { useSetSidebarView } from "@/hooks/projects/useSidebarView";
import { usePhoneLayout } from "@/hooks/ui/useViewport";
import { useWindowRoot } from "@/lib/themeRoot";
import {
  createExternalStore,
  useExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";

const store = createExternalStore<{
  key: string | null;
  // Tracked per window root in the store so remounting the forest does not
  // re-follow the same page.
  followed: ReadonlyMap<HTMLElement, string>;
}>({ key: null, followed: new Map() });

export function setOpenProject(groupKey: string | null): void {
  const state = store.get();
  if (state.key !== groupKey) store.publish({ ...state, key: groupKey });
}

export function useGoToProject(): (project: Project, deviceId: string) => void {
  const localDeviceId = useApi().deviceId;
  const phone = usePhoneLayout();
  const navigate = useNavigate();
  const { mutate: setView } = useSetSidebarView();
  return (project, deviceId) => {
    setOpenProject(
      projectGroupKey(project, {
        deviceId,
        isThisDevice: deviceId === localDeviceId,
      }),
    );
    if (phone) {
      void navigate({ to: "/forest/$view", params: { view: "projects" } });
    } else {
      setView("projects");
    }
  };
}

function withFollowed(root: HTMLElement, page: string | null) {
  const followed = new Map(store.get().followed);
  if (page === null) followed.delete(root);
  else followed.set(root, page);
  return followed;
}

// Compute the followed key during render and sync the store after so deep links
// paint without flashing the list.
export function useOpenProject(items: readonly ForestItem[]): {
  openKey: string | null;
  onScreenKey: string | undefined;
} {
  const { key, followed: followedBy } = useExternalStore(store);
  const root = useWindowRoot();
  const followed = followedBy.get(root) ?? null;
  const { deviceId, projectId, worktreeId } = usePageOnScreen();
  const page =
    deviceId === undefined || projectId === undefined
      ? null
      : `${deviceId}:${projectId}:${worktreeId ?? ""}`;
  const onScreen = items.find(
    (item) =>
      item.device.deviceId === deviceId && item.project.id === projectId,
  );
  const onScreenKey = onScreen && groupKeyOf(onScreen);
  const follow =
    page !== null && page !== followed && onScreenKey !== undefined;
  useEffect(() => {
    if (follow) {
      store.publish({ key: onScreenKey, followed: withFollowed(root, page) });
    } else if (page === null && followed !== null) {
      store.publish({ ...store.get(), followed: withFollowed(root, null) });
    }
  });
  return { openKey: follow ? onScreenKey : key, onScreenKey };
}

// Select each param separately so unrelated route changes do not re-render
// callers.
export function usePageOnScreen(): {
  deviceId: string | undefined;
  projectId: string | undefined;
  worktreeId: string | undefined;
} {
  const deviceId = useParams({ strict: false, select: (p) => p.deviceId });
  const projectId = useParams({ strict: false, select: (p) => p.projectId });
  const worktreeId = useParams({ strict: false, select: (p) => p.worktreeId });
  return { deviceId, projectId, worktreeId };
}
