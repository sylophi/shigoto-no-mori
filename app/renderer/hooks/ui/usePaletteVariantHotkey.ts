import { useEffect, useEffectEvent } from "react";
import {
  DEFAULT_LIGHT_THEME,
  type LightTheme,
  LIGHT_THEMES,
  nextVariant,
} from "@shigomori/ui/lib/themes.ts";
import { useClientConfigPatch } from "@/hooks/config/useClientConfigPatch";
import { isEditableTarget, isOverlayOpen, isRawKeySurface } from "@/lib/dom";
import { useRegistry } from "@/lib/runtime/viewHooks";
import { clientConfigNow } from "@/hooks/config/useClientConfig";
import { useLook } from "./useLook";

// Ctrl+Alt+Shift+L steps the saved light palette through its variants. It is
// hidden, so it stays outside the keymap. It listens only while the window
// shows the saved pick (no preview staged over it).
export function usePaletteVariantHotkey(enabled: boolean): void {
  const registry = useRegistry();
  const { resolved, saved, applied } = useLook();
  const { mutate } = useClientConfigPatch(
    (next: LightTheme) => ({ lightTheme: next }),
    "Couldn't switch the palette",
  );
  const listening =
    enabled &&
    applied.doubutsu &&
    resolved === "light" &&
    applied.light === saved.light &&
    nextVariant(LIGHT_THEMES, saved.light) !== null;

  const pick = useEffectEvent(mutate);
  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.code !== "KeyL" ||
        !(e.ctrlKey && e.altKey && e.shiftKey) ||
        e.metaKey ||
        e.repeat ||
        e.isComposing
      ) {
        return;
      }
      if (isEditableTarget(e.target) || isRawKeySurface(e.target)) return;
      if (isOverlayOpen()) return;
      // Read at press time: two quick presses off the rendered pick would
      // both write the same step.
      const current =
        clientConfigNow(registry)?.lightTheme ?? DEFAULT_LIGHT_THEME;
      const next = nextVariant(LIGHT_THEMES, current);
      if (next === null) return;
      e.preventDefault();
      pick(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [listening, registry]);
}
