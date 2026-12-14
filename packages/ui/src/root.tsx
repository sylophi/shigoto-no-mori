// The element a window's theme lives on. Overlays mount inside it so they
// wear the window's theme. Undefined in a server render.
import { createContext, useContext } from "react";

const ThemeRootContext = createContext<HTMLElement | undefined>(undefined);

export const ThemeRootProvider = ThemeRootContext.Provider;

export function useThemeRoot(): HTMLElement | undefined {
  return useContext(ThemeRootContext);
}

const themeSnapshot = (root: Element) =>
  `${root.classList.contains("dark") ? "1" : "0"}:${root.classList.contains("doubutsu") ? "1" : "0"}:${root.getAttribute("data-palette") ?? ""}`;

export function watchTheme(root: Element, onChange: () => void): () => void {
  let last = themeSnapshot(root);
  const observer = new MutationObserver(() => {
    const next = themeSnapshot(root);
    if (next === last) return;
    last = next;
    onChange();
  });
  observer.observe(root, { attributeFilter: ["class", "data-palette"] });
  return () => observer.disconnect();
}
