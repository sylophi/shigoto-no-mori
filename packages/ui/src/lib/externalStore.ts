// `publish` needs a new snapshot reference per change.
import { useSyncExternalStore } from "react";

export type ExternalStore<T> = {
  get: () => T;
  subscribe: (listener: () => void) => () => void;
  publish: (next: T) => void;
};

export function createExternalStore<T>(initial: T): ExternalStore<T> {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish(next) {
      snapshot = next;
      for (const listener of listeners) listener();
    },
  };
}

// A reader of one field writes its own selector over useSyncExternalStore,
// so a change elsewhere in the snapshot leaves it alone.
export function useExternalStore<T>(store: ExternalStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
