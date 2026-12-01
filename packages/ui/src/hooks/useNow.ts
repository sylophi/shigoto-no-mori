import { useSyncExternalStore } from "react";

// One interval serves every subscriber, and only while someone subscribes and
// the document is visible. Coarse on purpose: under a minute labels show
// seconds, so they lag by up to a tick.
const TICK_MS = 10_000;

let now = Date.now();
let timer: number | null = null;
const listeners = new Set<() => void>();

function tick(): void {
  now = Date.now();
  for (const listener of listeners) listener();
}

function start(): void {
  if (timer !== null || document.visibilityState === "hidden") return;
  timer = window.setInterval(tick, TICK_MS);
}

function stop(): void {
  if (timer === null) return;
  window.clearInterval(timer);
  timer = null;
}

function onVisibilityChange(): void {
  if (document.visibilityState === "hidden") {
    stop();
    return;
  }
  tick();
  start();
}

export function subscribeClock(listener: () => void): () => void {
  if (listeners.size === 0) {
    // The clock froze when the last subscriber left.
    now = Date.now();
    document.addEventListener("visibilitychange", onVisibilityChange);
    start();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stop();
    }
  };
}

function getSnapshot(): number {
  return now;
}

export function useNow(): number {
  return useSyncExternalStore(subscribeClock, getSnapshot, getSnapshot);
}
