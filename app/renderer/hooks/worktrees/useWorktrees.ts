import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import * as Atom from "effect/reactivity/Atom";
import { useHostScope } from "@/hooks/remote/useHostScope";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  hostViewAtom,
  optimisticView,
  overlay,
  type ViewState,
} from "@/lib/runtime/atoms";
import {
  type LiveViewState,
  useView,
  useViews,
  viewsOf,
} from "@/lib/runtime/viewHooks";
import { noteWorktreeList } from "@/lib/viewFeed";

export const worktreeListKey = (deviceId: string, projectId: string) =>
  `${deviceId}\n${projectId}`;

export const worktreesAtom = Atom.family((key: string) => {
  const [deviceId = "", projectId = ""] = key.split("\n");
  return hostViewAtom({
    deviceId,
    view: (api) => api.view(worktreesContract, "watch", { projectId }),
    onValue: (list) => noteWorktreeList({ key, deviceId, list }),
    onStop: () => noteWorktreeList({ key, deviceId, list: null }),
  });
});

const shownWorktreesAtom = Atom.family((key: string) =>
  optimisticView(worktreesAtom(key)),
);

// A switch shows at once and the call's answer uncovers the host's row.
export function changeWorktreeRow(
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  projectId: string,
  worktreeId: string,
  patch: (worktree: Worktree) => Worktree,
): { readonly end: (failed?: boolean) => void } {
  return overlay(
    registry,
    shownWorktreesAtom(worktreeListKey(deviceId, projectId)),
    (list) => list.map((w) => (w.id === worktreeId ? patch(w) : w)),
  );
}

// Bumped on worktree removal so recreated worktrees with the same path-hash id
// do not reuse idle-cached views.
const viewGenerations = new Map<string, number>();

export const worktreeViewGeneration = (deviceId: string, worktreeId: string) =>
  viewGenerations.get(`${deviceId}\n${worktreeId}`) ?? 0;

export function forgetWorktreeViews(
  deviceId: string,
  worktreeId: string,
): void {
  viewGenerations.set(
    `${deviceId}\n${worktreeId}`,
    worktreeViewGeneration(deviceId, worktreeId) + 1,
  );
}

export function useDeviceWorktrees(
  deviceId: string,
  projectId: string | null,
  enabled = true,
): LiveViewState<readonly Worktree[]> {
  return useView(
    enabled && projectId !== null && deviceId !== ""
      ? shownWorktreesAtom(worktreeListKey(deviceId, projectId))
      : null,
  );
}

export function useWorktrees(projectId: string | null) {
  const { deviceId, hasHost } = useHostScope();
  return useDeviceWorktrees(deviceId, projectId, hasHost);
}

export const someWorktreesAtom = viewsOf((key) => shownWorktreesAtom(key));

export function useAllProjectWorktrees(
  projects: readonly Project[],
): readonly ViewState<readonly Worktree[]>[] {
  const { deviceId, hasHost } = useHostScope();
  return useViews(
    someWorktreesAtom,
    projects.map((project) =>
      hasHost && project.pathExists !== false
        ? worktreeListKey(deviceId, project.id)
        : null,
    ),
  );
}
