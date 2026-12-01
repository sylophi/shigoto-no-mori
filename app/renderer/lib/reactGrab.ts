import { safelyInstallRDTHook } from "bippy";
import type { ReactGrabAPI } from "react-grab/core";

// React registers with the devtools hook as it loads, and React Grab reads
// the components through it, so this module is the first an entry imports.
safelyInstallRDTHook();

// Hidden, so it stays outside the keymap. Its own key (⌘C) is off, so a
// copy stays a copy.
let grab: Promise<ReactGrabAPI> | null = null;

function toggleGrab() {
  grab ??= import("react-grab/core").then(({ init }) => {
    const api = init({ telemetry: false, activationKey: () => false });
    api.registerPlugin({
      name: "shigomori",
      theme: { toolbar: { enabled: false } },
    });
    return api;
  });
  void grab.then((api) => api.toggle());
}

export function listenForReactGrab(): void {
  // Capture, so a focused terminal doesn't take the keys first.
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        e.code !== "KeyG" ||
        !(e.metaKey || e.ctrlKey) ||
        !e.shiftKey ||
        e.altKey ||
        e.repeat
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      toggleGrab();
    },
    true,
  );
}
