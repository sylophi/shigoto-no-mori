// Read from the document, since the listeners below know nothing until
// the first event: a window opened behind another must start unfocused.
export function documentFocused(): boolean {
  return document.hasFocus() && document.visibilityState === "visible";
}

const listeners = new Set<(focused: boolean) => void>();
let focused: boolean | undefined;

export function setWindowFocused(next: boolean): void {
  if (next === focused) return;
  focused = next;
  for (const listener of listeners) listener(next);
}

export function onWindowFocus(
  listener: (focused: boolean) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
