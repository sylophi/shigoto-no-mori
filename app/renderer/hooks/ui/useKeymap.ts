import { useEffect, useEffectEvent, useState } from "react";
import {
  createExternalStore,
  useExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";
import {
  type Binding,
  type HeldModifiers,
  KEYMAP_ACTIONS,
  NO_MODIFIERS,
  TERMINAL_SCOPE_ACTIONS,
  menuAccelerators,
  resolveKeymap,
  sameModifiers,
} from "@shigomori/ui/lib/keymap.ts";
import { isMac, viewerOs } from "@shigomori/ui/lib/platform.ts";
import { useClientConfigValue } from "@/hooks/config/useClientConfig";
import { onWindowFocus } from "@/lib/focus";
import {
  isEditableTarget,
  isInTerminalTabs,
  isOverlayOpen,
  isRawKeySurface,
} from "@/lib/dom";
import { useHasLocalHost } from "@/lib/localHost";
import { useApi } from "@/lib/runtime/pageApi";

export const keymapOf = (
  stored: Readonly<Record<string, string>> | undefined,
  desktop: boolean,
) => resolveKeymap(stored, { mac: isMac, desktop });

export function useKeymap(): ReadonlyMap<string, Binding> {
  const keybindings = useClientConfigValue((config) => config?.keybindings);
  return keymapOf(keybindings, useHasLocalHost());
}

const recording = createExternalStore(false);

export function useKeymapRecording(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    recording.publish(true);
    return () => recording.publish(false);
  }, [on]);
}

export function useBinding(id: string): Binding {
  const binding = useKeymap().get(id);
  if (!binding) throw new Error(`No action ${id} in this window's keymap`);
  return binding;
}

type Handler = {
  // Return false to decline the key and let later handlers run.
  readonly run: (e: KeyboardEvent) => boolean | void;
  readonly overOverlays: boolean;
};

const handlers = new Map<string, Handler[]>();

export function useKeymapAction(
  id: string,
  run: (e: KeyboardEvent) => boolean | void,
  options: { enabled?: boolean; overOverlays?: boolean } = {},
): void {
  useKeymapActions([id], (_id, e) => run(e), options);
}

export function useKeymapActions(
  ids: readonly string[],
  run: (id: string, e: KeyboardEvent) => boolean | void,
  { enabled = true, overOverlays = false } = {},
): void {
  const latest = useEffectEvent(run);
  const key = ids.join(" ");
  useEffect(() => {
    if (!enabled) return;
    const registered = key.split(" ").map((id) => {
      const handler: Handler = { run: (e) => latest(id, e), overOverlays };
      handlers.set(id, [...(handlers.get(id) ?? []), handler]);
      return [id, handler] as const;
    });
    return () => {
      for (const [id, handler] of registered) {
        const left = (handlers.get(id) ?? []).filter((h) => h !== handler);
        if (left.length > 0) handlers.set(id, left);
        else handlers.delete(id);
      }
    };
  }, [key, enabled, overOverlays]);
}

function pressedActions(
  keymap: ReadonlyMap<string, Binding>,
  e: KeyboardEvent,
): { id: string; handler: Handler }[] {
  const found: { id: string; handler: Handler }[] = [];
  for (const [id, binding] of keymap) {
    const handler = handlers.get(id)?.at(-1);
    if (handler && binding.matches(e)) found.push({ id, handler });
  }
  return found;
}

const TERMINAL_ACTIONS = new Set(
  KEYMAP_ACTIONS.filter((action) => action.terminal).map((action) => action.id),
);

const MENU_ACTIONS = KEYMAP_ACTIONS.filter((action) => action.menu).map(
  (action) => action.id,
);

// Windows Ctrl chords reserved for the app (Ctrl+Shift+letter, Ctrl+digit,
// Ctrl+,) so shell Ctrl chords pass through.
const pastShell = (e: KeyboardEvent): boolean =>
  viewerOs === "windows" &&
  e.ctrlKey &&
  !e.altKey &&
  ((e.shiftKey && /^Key[A-Z]$/.test(e.code)) ||
    /^(Digit\d|Comma)$/.test(e.code));

const CTRL_TWIN_ACTIONS = new Set(
  KEYMAP_ACTIONS.filter((action) => action.ctrlTwin).map((action) => action.id),
);

// Terminal shortcuts capture before xterm sees them. Page shortcuts bubble so
// editors can consume keys first.
export function useKeymapListener(): void {
  const keymap = useKeymap();
  const paused = useExternalStore(recording);
  useEffect(() => {
    if (paused) return;
    const run = (
      e: KeyboardEvent,
      found: { id: string; handler: Handler }[],
    ) => {
      const overlay = isOverlayOpen();
      found.sort(
        (a, b) =>
          Number(TERMINAL_SCOPE_ACTIONS.has(b.id)) -
          Number(TERMINAL_SCOPE_ACTIONS.has(a.id)),
      );
      for (const { handler } of found) {
        if (overlay && !handler.overOverlays) continue;
        if (handler.run(e) === false) continue;
        e.preventDefault();
        return true;
      }
      return false;
    };
    const fromTerminal = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || !isRawKeySurface(e.target)) return;
      const app = pastShell(e);
      const found = pressedActions(keymap, e).filter(
        ({ id }) => TERMINAL_ACTIONS.has(id) || (isMac && e.metaKey) || app,
      );
      if (run(e, found)) e.stopPropagation();
      // Stop xterm from consuming Windows menu chords so Electron's menu can
      // handle them.
      else if (app && MENU_ACTIONS.some((id) => keymap.get(id)?.matches(e))) {
        e.stopPropagation();
      }
    };
    const fromPage = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.defaultPrevented) return;
      if (isRawKeySurface(e.target)) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const found = pressedActions(keymap, e).filter(({ id }) =>
        TERMINAL_SCOPE_ACTIONS.has(id)
          ? isInTerminalTabs(e.target) && ((isMac && e.metaKey) || pastShell(e))
          : mod ||
            TERMINAL_ACTIONS.has(id) ||
            (isMac && e.ctrlKey && CTRL_TWIN_ACTIONS.has(id)) ||
            !isEditableTarget(e.target),
      );
      run(e, found);
    };
    window.addEventListener("keydown", fromTerminal, true);
    window.addEventListener("keydown", fromPage);
    return () => {
      window.removeEventListener("keydown", fromTerminal, true);
      window.removeEventListener("keydown", fromPage);
    };
  }, [keymap, paused]);
  useMenuChords(keymap, paused);
}

// Strips terminal-scoped chords from the native menu while terminal tabs have
// focus so the menu does not steal them.
function useMenuChords(
  keymap: ReadonlyMap<string, Binding>,
  paused: boolean,
): void {
  const api = useApi();
  const hasLocalHost = useHasLocalHost();
  useEffect(() => {
    if (!hasLocalHost) return;
    let inTerminal = isInTerminalTabs(document.activeElement);
    const send = () => {
      const chords = paused ? {} : menuAccelerators(keymap, inTerminal);
      void api.run(api.menu.setChords({ chords }));
    };
    const follow = (target: EventTarget | null) => {
      if (isInTerminalTabs(target) === inTerminal) return;
      inTerminal = !inTerminal;
      send();
    };
    const onFocusIn = (e: FocusEvent) => follow(e.target);
    const onFocusOut = (e: FocusEvent) => follow(e.relatedTarget);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("focusout", onFocusOut);
    send();
    return () => {
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("focusout", onFocusOut);
    };
  }, [keymap, paused, api, hasLocalHost]);
}

const modifiersOf = (e: KeyboardEvent): HeldModifiers => ({
  meta: e.metaKey,
  ctrl: e.ctrlKey,
  alt: e.altKey,
  shift: e.shiftKey,
});

const MODIFIER_KEYS = new Set(["Meta", "Control", "Alt", "Shift"]);

// Delay before showing held-modifier hints so normal chords (Cmd+C) do not
// flash them.
const HOLD_MS = 400;

// Cleared on blur because switching apps swallows the keyup event.
export function useHeldModifiers(enabled: boolean): HeldModifiers {
  const [held, setHeld] = useState<HeldModifiers>(NO_MODIFIERS);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = (e: KeyboardEvent) => {
      if (e.repeat) return;
      clearTimeout(timer);
      setHeld(NO_MODIFIERS);
      if (!MODIFIER_KEYS.has(e.key)) return;
      const next = modifiersOf(e);
      if (!sameModifiers(next, NO_MODIFIERS)) {
        timer = setTimeout(() => setHeld(next), HOLD_MS);
      }
    };
    window.addEventListener("keydown", update, true);
    window.addEventListener("keyup", update, true);
    const stopFollowingFocus = onWindowFocus((focused) => {
      if (focused) return;
      clearTimeout(timer);
      setHeld(NO_MODIFIERS);
    });
    return () => {
      window.removeEventListener("keydown", update, true);
      window.removeEventListener("keyup", update, true);
      stopFollowingFocus();
      clearTimeout(timer);
      setHeld(NO_MODIFIERS);
    };
  }, [enabled]);

  return held;
}
