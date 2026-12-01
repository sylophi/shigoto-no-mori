// A phone or tablet browser counts as a Mac, whose glyphs its keyboards print.
// So does a render with no browser.
export const viewerOs: "mac" | "windows" | "other" =
  typeof window === "undefined" || /Mac|iPhone|iPad/.test(navigator.platform)
    ? "mac"
    : navigator.platform.startsWith("Win")
      ? "windows"
      : "other";

// ⌘ or Ctrl: which key `Mod` is here.
export const isMac = viewerOs === "mac";

// The side the window's own buttons are on. The theme root's data-sidebar-side
// says which, and index.css's `sidebar-right:` reads the same attribute.
export type SidebarSide = "left" | "right";

export const sidebarSideOf = (root: HTMLElement): SidebarSide =>
  root.dataset["sidebarSide"] === "right" ? "right" : "left";
