// A render gate rather than CSS `hidden`: the wide layout mounts the static
// sidebar and its full forest query fan-out, which a phone must not pay for.
import { useSyncExternalStore } from "react";
import {
  createExternalStore,
  type ExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";
import { useHasLocalHost } from "@/lib/localHost";
import { useWindowRoot } from "@/lib/themeRoot";

// Matches the `web` container query in phone.css (48rem).
const PHONE_BELOW_PX = 768;

// One observer per window root, made on first use so importing this module
// needs no window.
const phoneStores = new WeakMap<HTMLElement, ExternalStore<boolean>>();
function rootIsNarrow(root: HTMLElement): ExternalStore<boolean> {
  const known = phoneStores.get(root);
  if (known) return known;
  const narrow = () => root.getBoundingClientRect().width < PHONE_BELOW_PX;
  const store = createExternalStore(narrow());
  new ResizeObserver(() => {
    const next = narrow();
    if (next !== store.get()) store.publish(next);
  }).observe(root);
  phoneStores.set(root, store);
  return store;
}

// The desktop window never takes the phone layout: its minimum width sits
// below the breakpoint, and a folded sidebar would put its toggle under the
// traffic lights.
const subscribeToNothing = () => () => {};

export function isPhoneLayout(
  root: HTMLElement,
  hasLocalHost: boolean,
): boolean {
  return !hasLocalHost && rootIsNarrow(root).get();
}

export function usePhoneLayout(): boolean {
  const hasLocalHost = useHasLocalHost();
  const root = useWindowRoot();
  return useSyncExternalStore(
    hasLocalHost
      ? subscribeToNothing
      : (onChange) => rootIsNarrow(root).subscribe(onChange),
    () => isPhoneLayout(root, hasLocalHost),
  );
}
