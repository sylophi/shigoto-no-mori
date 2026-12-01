import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import * as Atom from "effect/reactivity/Atom";
import { useHostScope } from "@/hooks/remote/useHostScope";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  endWith,
  hostViewAtom,
  layOver,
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

const listOf = (deviceId: string, projectId: string) => {
  const key = worktreeListKey(deviceId, projectId);
  return { view: worktreesAtom(key), shown: shownWorktreesAtom(key) };
};

export function writeBackWorktree(
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  worktree: Worktree,
): void {
  const { view, shown } = listOf(deviceId, worktree.projectId);
  layOver(
    registry,
    shown,
    view,
    (list) => list.map((w) => (w.id === worktree.id ? worktree : w)),
    "next",
  );
}

export function spliceWorktreeRow(
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  worktree: Worktree,
  replacesId?: string,
): void {
  const { view, shown } = listOf(deviceId, worktree.projectId);
  layOver(
    registry,
    shown,
    view,
    (list) => {
      const at = list.findIndex(
        (w) => w.id === worktree.id || w.id === replacesId,
      );
      return at === -1 ? [...list, worktree] : list.with(at, worktree);
    },
    { caughtUp: (list) => list.some((w) => w.id === worktree.id) },
  );
}

export function changeWorktreeRow(
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  projectId: string,
  worktreeId: string,
  patch: (worktree: Worktree) => Worktree,
): { answered: (worktree: Worktree) => void; failed: () => void } {
  const { view, shown } = listOf(deviceId, projectId);
  const laid = overlay(registry, shown, (list) =>
    list.map((w) => (w.id === worktreeId ? patch(w) : w)),
  );
  return {
    answered: (worktree) => {
      laid.replace((list) =>
        list.map((w) => (w.id === worktree.id ? worktree : w)),
      );
      endWith(registry, view, laid, "next");
    },
    failed: () => laid.end(true),
  };
}

export function forgetWorktreeRows(
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  projectId: string,
  worktreeIds: readonly string[],
): void {
  const { view, shown } = listOf(deviceId, projectId);
  const gone = (w: Worktree) => worktreeIds.includes(w.id);
  layOver(registry, shown, view, (list) => list.filter((w) => !gone(w)), {
    caughtUp: (list) => !list.some(gone),
  });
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
