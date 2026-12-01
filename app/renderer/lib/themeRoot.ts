// The element a window's theme classes, data-palette and data-shell live
// on. A frame on the marketing site is one element of many on its page.
import { useThemeRoot } from "@shigomori/ui/root.tsx";
import { type SidebarSide, sidebarSideOf } from "@shigomori/ui/lib/platform.ts";

export function pageRoot(): HTMLElement {
  const root = document.getElementById("root");
  if (!root) throw new Error("#root missing from the page");
  return root;
}

export function useWindowRoot(): HTMLElement {
  const root = useThemeRoot();
  if (!root) throw new Error("rendered outside a mounted window");
  return root;
}

export function useSidebarSide(): SidebarSide {
  return sidebarSideOf(useWindowRoot());
}
