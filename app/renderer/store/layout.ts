// Each size is null until dragged, and shared by every worktree's drawer.
import {
  createExternalStore,
  useExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";
import {
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
} from "@shigomori/ui/views/AppShellView.tsx";
import { readStored, removeStored, writeStored } from "@/lib/localStorage";

const SIDEBAR_KEY = "sidebar.width";
const PERSIST_DEBOUNCE_MS = 150;

const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleWrite(key: string, value: string): void {
  const existing = persistTimers.get(key);
  if (existing !== undefined) clearTimeout(existing);
  persistTimers.set(
    key,
    setTimeout(() => {
      persistTimers.delete(key);
      writeStored(key, value);
    }, PERSIST_DEBOUNCE_MS),
  );
}

function cancelWrite(key: string): void {
  const existing = persistTimers.get(key);
  if (existing !== undefined) {
    clearTimeout(existing);
    persistTimers.delete(key);
  }
}

const clampSidebar = (width: number): number =>
  Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width));

const sidebarStore = createExternalStore(
  clampSidebar(Number(readStored(SIDEBAR_KEY)) || SIDEBAR_DEFAULT),
);

export const useSidebarWidth = () => useExternalStore(sidebarStore);

export function setSidebarWidth(width: number): void {
  const clamped = clampSidebar(Math.round(width));
  scheduleWrite(SIDEBAR_KEY, String(clamped));
  sidebarStore.publish(clamped);
}

const HEIGHT_KEY = "terminalDrawer.height";
const WIDTH_KEY = "terminalDrawer.width";
const readSize = (key: string): number | null =>
  Number(readStored(key)) || null;

const drawerSizeStore = createExternalStore<{
  readonly height: number | null;
  readonly width: number | null;
}>({ height: readSize(HEIGHT_KEY), width: readSize(WIDTH_KEY) });

export const useDrawerSizes = () => useExternalStore(drawerSizeStore);

export function setDrawerSize(side: boolean, size: number): void {
  const sizes = drawerSizeStore.get();
  scheduleWrite(side ? WIDTH_KEY : HEIGHT_KEY, String(size));
  drawerSizeStore.publish(
    side ? { ...sizes, width: size } : { ...sizes, height: size },
  );
}

export function resetLayout(): void {
  cancelWrite(SIDEBAR_KEY);
  removeStored(SIDEBAR_KEY);
  sidebarStore.publish(SIDEBAR_DEFAULT);
  cancelWrite(HEIGHT_KEY);
  removeStored(HEIGHT_KEY);
  cancelWrite(WIDTH_KEY);
  removeStored(WIDTH_KEY);
  drawerSizeStore.publish({ height: null, width: null });
}
