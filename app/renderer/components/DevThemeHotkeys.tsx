import { useEffect } from "react";
import { isEditableTarget, isRawKeySurface } from "@/lib/dom";
import { useLook } from "@/hooks/ui/useLook";
import { DARK_THEMES, LIGHT_THEMES } from "@shigomori/ui/lib/themes.ts";
import { useApi } from "@/lib/runtime/pageApi";

const DARK_CYCLE = DARK_THEMES.map((option) => option.id);
const LIGHT_CYCLE = LIGHT_THEMES.map((option) => option.id);

// Dev-only: Ctrl+T light/dark, Ctrl+D doubutsu, Ctrl+P next palette, Ctrl+R
// reset. Bare Ctrl keeps clear of the menu accelerators. Capture phase, to
// claim a key before a raw-key surface (the script console) does: there Ctrl+D
// is EOF, which dev servers read as "terminal closed" and exit on.
export function DevThemeHotkeys() {
  const api = useApi();
  // This build's flag, never the host's.
  const isDev = api.isDev;
  // Primitives, since a fresh look object each render would re-subscribe.
  const {
    resolved,
    applied: { doubutsu, light, dark },
    setOverride,
  } = useLook();

  useEffect(() => {
    if (!isDev) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat) {
        return;
      }
      // These are Emacs-style edit bindings in macOS text fields, so those win.
      const rawSurface = isRawKeySurface(e.target);
      if (isEditableTarget(e.target) && !rawSurface) return;
      if (!["KeyT", "KeyD", "KeyP", "KeyR"].includes(e.code)) return;
      // A shell's previous-history key, worth more in the console.
      if (e.code === "KeyP" && rawSurface) return;
      e.preventDefault();
      if (rawSurface) e.stopPropagation();
      if (e.code === "KeyT") {
        setOverride({ theme: resolved === "dark" ? "light" : "dark" });
      } else if (e.code === "KeyD") {
        setOverride({ doubutsu: !doubutsu });
      } else if (e.code === "KeyP") {
        if (resolved === "dark") {
          const i = DARK_CYCLE.indexOf(dark);
          setOverride({
            doubutsu: true,
            dark: DARK_CYCLE[(i + 1) % DARK_CYCLE.length],
          });
        } else {
          const i = LIGHT_CYCLE.indexOf(light);
          setOverride({
            doubutsu: true,
            light: LIGHT_CYCLE[(i + 1) % LIGHT_CYCLE.length],
          });
        }
      } else {
        setOverride(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isDev, resolved, doubutsu, light, dark, setOverride]);

  return null;
}
