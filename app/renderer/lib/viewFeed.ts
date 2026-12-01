// For the watchers that read every worktree and project view outside
// React.
import type { Project, Worktree } from "@shigomori/contracts/schemas";

export type WorktreeListEvent = {
  readonly key: string;
  readonly deviceId: string;
  readonly list: readonly Worktree[] | null;
};

const listeners = new Set<(event: WorktreeListEvent) => void>();
const lists = new Map<
  string,
  { deviceId: string; list: readonly Worktree[] }
>();
const projects = new Map<string, readonly Project[]>();

export function onWorktreeLists(
  listener: (event: WorktreeListEvent) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function noteWorktreeList(event: WorktreeListEvent): void {
  if (event.list === null) lists.delete(event.key);
  else lists.set(event.key, { deviceId: event.deviceId, list: event.list });
  for (const listener of listeners) listener(event);
}

export function heldWorktreeLists(): readonly {
  deviceId: string;
  list: readonly Worktree[];
}[] {
  return [...lists.values()];
}

export function noteProjects(
  deviceId: string,
  list: readonly Project[] | null,
): void {
  if (list === null) projects.delete(deviceId);
  else projects.set(deviceId, list);
}

export function heldProjects(deviceId: string): readonly Project[] | undefined {
  return projects.get(deviceId);
}
