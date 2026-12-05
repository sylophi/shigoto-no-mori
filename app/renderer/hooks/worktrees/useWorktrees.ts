import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import * as Atom from "effect/reactivity/Atom";
import { useHostScope } from "@/hooks/remote/useHostScope";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { hostViewAtom, shown, type ViewState } from "@/lib/runtime/atoms";
import {
  type LiveViewState,
  showing,
  useView,
  useViews,
  viewsOf,
  whenViewShows,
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

// A switch shows at once.
export function showingWorktreeRow<R>(
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  projectId: string,
  worktreeId: string,
  patch: (worktree: Worktree) => Worktree,
  call: () => Promise<R>,
): Promise<R> {
  const key = worktreeListKey(deviceId, projectId);
  return showing(
    registry,
    worktreesAtom(key),
    (list) => list.map((w) => (w.id === worktreeId ? patch(w) : w)),
    call,
  );
}

// For a call that adds a row or takes one away, whose answer the window acts
// on: the host has shown the change by then, and this window's list may be a
// moment behind it.
export const whenWorktreeListed = (
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  { projectId, id }: Pick<Worktree, "projectId" | "id">,
  listed = true,
): Promise<void> =>
  whenViewShows(
    registry,
    worktreesAtom(worktreeListKey(deviceId, projectId)),
    (list) => list.some((w) => w.id === id) === listed,
  );

export function useDeviceWorktrees(
  deviceId: string,
  projectId: string | null,
  enabled = true,
): LiveViewState<readonly Worktree[]> {
  return useView(
    enabled && projectId !== null && deviceId !== ""
      ? shown(worktreesAtom(worktreeListKey(deviceId, projectId)))
      : null,
  );
}

export function useWorktrees(projectId: string | null) {
  const { deviceId, hasHost } = useHostScope();
  return useDeviceWorktrees(deviceId, projectId, hasHost);
}

export const someWorktreesAtom = viewsOf((key) => shown(worktreesAtom(key)));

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
