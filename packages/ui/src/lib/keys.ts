import { isMac } from "./platform.ts";

// Keys no one rebinds. A hint spelled at its call site would show a Mac's glyph
// beside "Ctrl+Enter".
export const KEYS = isMac
  ? {
      enter: "↩",
      tab: "⇥",
      backspace: "⌫",
      shift: "⇧",
      modClick: "⌘click",
    }
  : {
      enter: "Enter",
      tab: "Tab",
      backspace: "Backspace",
      shift: "Shift",
      modClick: "Ctrl+click",
    };

// Ctrl with a click on a Mac is the context menu's.
export function isModClick(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return isMac ? e.metaKey : e.ctrlKey;
}
