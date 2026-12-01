// The element a window's theme lives on. Overlays mount inside it so they
// wear the window's theme. Undefined in a server render.
import { createContext, useContext } from "react";

const ThemeRootContext = createContext<HTMLElement | undefined>(undefined);

export const ThemeRootProvider = ThemeRootContext.Provider;

export function useThemeRoot(): HTMLElement | undefined {
  return useContext(ThemeRootContext);
}

export function watchTheme(root: Element, onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(root, { attributeFilter: ["class", "data-palette"] });
  return () => observer.disconnect();
}
