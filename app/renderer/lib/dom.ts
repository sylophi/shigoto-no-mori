// A text-entry context keeps every key but a `Mod` chord.
export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

// A terminal, where Ctrl+D is EOF and Ctrl+C an interrupt, keeps every key
// a shell can be sent. Surfaces opt in with data-keyboard-surface="raw".
export function isRawKeySurface(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('[data-keyboard-surface="raw"]') !== null
  );
}

// The tabs themselves hear the tabs' own keys.
export function isInTerminalTabs(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('[data-slot="terminal-tabs"]') !== null
  );
}

// The keymap's listener hears a key wherever focus sits, a dialog's
// trapped focus included, so it asks. One still animating out
// (data-closed) has already let go.
const OVERLAY_SLOTS = [
  "modal-shell",
  "sheet-content",
  "dropdown-menu-content",
  "popover-content",
  "combobox-popup",
  "blocking-overlay",
]
  .map((slot) => `[data-slot="${slot}"]:not([data-closed], [data-closed] *)`)
  .join(", ");

export function isOverlayOpen(): boolean {
  return Boolean(document.querySelector(OVERLAY_SLOTS));
}
