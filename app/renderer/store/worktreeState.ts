import { useSyncExternalStore } from "react";
import { readStoredJson, removeStored, writeStored } from "@/lib/localStorage";

// By device too: ids can be paths, so two devices with the same layout
// share them.
export interface WorktreeRef {
  readonly deviceId: string;
  readonly projectId: string;
  readonly worktreeId: string;
}

export const worktreeKey = ({
  deviceId,
  projectId,
  worktreeId,
}: WorktreeRef): string => `${deviceId}\n${projectId}\n${worktreeId}`;

export interface WorktreeStore<T> {
  get: (ref: WorktreeRef) => T;
  // From the value as it is now, so two changes before a re-render both land.
  update: (ref: WorktreeRef, change: (current: T) => T) => void;
  forget: (ref: WorktreeRef) => void;
  subscribe: (listener: () => void) => () => void;
}

const stores: {
  forget: (ref: WorktreeRef) => void;
  move: (from: WorktreeRef, to: WorktreeRef) => void;
}[] = [];

export function createWorktreeStore<T>({
  empty,
  persist,
  moves,
}: {
  // Set back to it, a persisted value leaves storage.
  empty: T;
  persist?: {
    key: (ref: WorktreeRef) => string;
    parse: (stored: Record<string, unknown>) => T;
  };
  moves: boolean;
}): WorktreeStore<T> {
  // By the storage key when persisted, so another window's write finds what
  // it replaces.
  const values = new Map<string, T>();
  const keyOf = persist ? persist.key : worktreeKey;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  if (persist) {
    // Another window writes storage but not this window's copy.
    window.addEventListener("storage", ({ key }) => {
      if (key === null) values.clear();
      else if (!values.delete(key)) return;
      notify();
    });
  }

  const get = (ref: WorktreeRef): T => {
    const key = keyOf(ref);
    const value = values.get(key);
    if (value !== undefined || !persist) return value ?? empty;
    // Kept once read, so every render reads the same value.
    const stored = persist.parse(readStoredJson(key, {}));
    values.set(key, stored);
    return stored;
  };

  const set = (ref: WorktreeRef, value: T) => {
    const key = keyOf(ref);
    values.set(key, value);
    if (persist) {
      if (value === empty) removeStored(key);
      else writeStored(key, JSON.stringify(value));
    }
    notify();
  };

  const forget = (ref: WorktreeRef) => {
    const key = keyOf(ref);
    if (!values.delete(key) && !persist) return;
    if (persist) removeStored(key);
    notify();
  };

  stores.push({
    forget,
    move(from, to) {
      if (!moves) return;
      const value = get(from);
      forget(from);
      if (value !== empty) set(to, value);
    },
  });

  return {
    get,
    update(ref, change) {
      const current = get(ref);
      const next = change(current);
      if (next !== current) set(ref, next);
    },
    forget,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useWorktreeStore<T>(
  store: WorktreeStore<T>,
  ref: WorktreeRef,
): T {
  const read = () => store.get(ref);
  return useSyncExternalStore(store.subscribe, read, read);
}

export function forgetWorktreeStores(ref: WorktreeRef): void {
  for (const store of stores) store.forget(ref);
}

export function moveWorktreeStores(from: WorktreeRef, to: WorktreeRef): void {
  for (const store of stores) store.move(from, to);
}
