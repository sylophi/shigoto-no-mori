// Whether a worktree's drawer is open is kept so visiting its pages
// opens no shell there. A tab is named by a terminal's id, or `script:`
// and its slot's param.
import {
  createExternalStore,
  useExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";
import { readStored, writeStored } from "@/lib/localStorage";
import { slotToParam, type ScriptSlot } from "./scriptSlot";
import {
  createWorktreeStore,
  useWorktreeStore,
  type WorktreeRef,
} from "./worktreeState";

type Drawer = {
  readonly open: boolean;
  // In the order they were opened.
  readonly scripts: readonly string[];
  readonly picked: string | null;
};

const CLOSED: Drawer = { open: false, scripts: [], picked: null };

const drawers = createWorktreeStore<Drawer>({ empty: CLOSED, moves: false });

export const useDrawer = (ref: WorktreeRef): Drawer =>
  useWorktreeStore(drawers, ref);

const SIDE_KEY = "terminalDrawer.side";
const sideStore = createExternalStore(readStored(SIDE_KEY) === "true");

export const useDrawerSide = () => useExternalStore(sideStore);

export const scriptTabId = (slot: ScriptSlot): string =>
  `script:${slotToParam(slot)}`;

// Oldest first, as its host lists them.
export const terminalTabLabel = (index: number): string =>
  `Terminal ${index + 1}`;

export function setDrawerOpen(ref: WorktreeRef, open: boolean): void {
  drawers.update(ref, (drawer) => ({ ...drawer, open }));
}

// A worktree's last terminal closed away from its drawer (on Live): with
// no console in it either, the drawer hides so the next visit opens no
// shell.
export function hideEmptyDrawer(ref: WorktreeRef): void {
  const drawer = drawers.get(ref);
  if (drawer.open && drawer.scripts.length === 0) setDrawerOpen(ref, false);
}

export function pickDrawerTab(ref: WorktreeRef, tab: string): void {
  drawers.update(ref, (drawer) => ({ ...drawer, picked: tab }));
}

export function openTerminalTab(ref: WorktreeRef, terminalId: string): void {
  drawers.update(ref, (drawer) => ({
    ...drawer,
    open: true,
    picked: terminalId,
  }));
}

export function openScriptTab(ref: WorktreeRef, slot: ScriptSlot): void {
  const param = slotToParam(slot);
  drawers.update(ref, (drawer) => ({
    open: true,
    scripts: drawer.scripts.includes(param)
      ? drawer.scripts
      : [...drawer.scripts, param],
    picked: scriptTabId(slot),
  }));
}

export function closeScriptTab(ref: WorktreeRef, slot: ScriptSlot): void {
  const param = slotToParam(slot);
  drawers.update(ref, (drawer) => ({
    ...drawer,
    scripts: drawer.scripts.filter((open) => open !== param),
  }));
}

export const forgetDrawer = drawers.forget;

export function setDrawerSide(side: boolean): void {
  writeStored(SIDE_KEY, String(side));
  sideStore.publish(side);
}
