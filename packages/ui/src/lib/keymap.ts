import { isMac } from "./platform.ts";

type KeymapScope =
  | "window"
  | "worktree"
  | "changes"
  | "palette"
  | "folders"
  | "editing"
  | "terminal";

const SCOPE_LABELS: Readonly<Record<KeymapScope, string>> = {
  window: "Anywhere",
  worktree: "A worktree's page",
  changes: "Changes",
  palette: "The palette",
  folders: "Adding a project, picking a folder",
  editing: "Editing a description or a commit's message",
  terminal: "A focused terminal",
};

export interface KeymapAction {
  readonly id: string;
  readonly label: string;
  readonly chord: string;
  readonly scope: KeymapScope;
  readonly menu?: true;
  // Focused terminal yields this shortcut to the app.
  readonly terminal?: true;
  // On macOS, also matches Ctrl in place of Cmd.
  readonly ctrlTwin?: true;
}

const terminalTab = (n: number): KeymapAction => ({
  id: `terminalTab${n}`,
  label: `Go to tab ${n}`,
  chord: `Mod+${n}`,
  scope: "terminal",
});

const launchTool = (n: number): KeymapAction => ({
  id: `launchTool${n}`,
  label: `Launch tool ${n}`,
  chord: `Mod+${n}`,
  scope: "window",
  menu: true,
});

export const KEYMAP_ACTIONS: readonly KeymapAction[] = [
  {
    id: "palette",
    label: "Open or close the palette",
    chord: "Mod+K",
    scope: "window",
    ctrlTwin: true,
  },
  {
    id: "newWindow",
    label: "New window",
    chord: "Mod+N",
    scope: "window",
    menu: true,
  },
  {
    id: "closeWindow",
    label: "Close the window",
    chord: "Mod+W",
    scope: "window",
    menu: true,
  },
  {
    id: "addProject",
    label: "Add a project",
    chord: "Mod+Shift+N",
    scope: "window",
    menu: true,
  },
  {
    id: "settings",
    label: "Settings",
    chord: "Mod+,",
    scope: "window",
    menu: true,
  },
  { id: "back", label: "Go back", chord: "Escape", scope: "window" },
  {
    id: "sidebarLayout",
    label: "Switch the sidebar's layout",
    chord: "Tab",
    scope: "window",
  },
  // Uses Ctrl everywhere because Cmd+backtick cycles macOS windows.
  {
    id: "terminal",
    label: "Show or hide the terminal",
    chord: "Ctrl+`",
    scope: "worktree",
    terminal: true,
  },
  {
    id: "find",
    label: "Find in a diff or a file",
    chord: "Mod+F",
    scope: "worktree",
  },
  {
    id: "commit",
    label: "Commit, or push with nothing to commit",
    chord: "Mod+Enter",
    scope: "changes",
    ctrlTwin: true,
  },
  {
    id: "paletteChanges",
    label: "Open the worktree's changes",
    chord: "Mod+Enter",
    scope: "palette",
    ctrlTwin: true,
  },
  {
    id: "confirm",
    label: "Add or pick what is typed",
    chord: "Mod+Enter",
    scope: "folders",
  },
  {
    id: "save",
    label: "Save what is being edited",
    chord: "Mod+Enter",
    scope: "editing",
    ctrlTwin: true,
  },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(launchTool),
  { id: "newTerminalTab", label: "New tab", chord: "Mod+T", scope: "terminal" },
  {
    id: "closeTerminalTab",
    label: "Close the tab",
    chord: "Mod+W",
    scope: "terminal",
  },
  {
    id: "previousTerminalTab",
    label: "Previous tab",
    chord: "Mod+Shift+[",
    scope: "terminal",
  },
  {
    id: "nextTerminalTab",
    label: "Next tab",
    chord: "Mod+Shift+]",
    scope: "terminal",
  },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(terminalTab),
];

export const TERMINAL_SCOPE_ACTIONS: ReadonlySet<string> = new Set(
  KEYMAP_ACTIONS.filter((action) => action.scope === "terminal").map(
    (action) => action.id,
  ),
);

const actionOf = (id: string): KeymapAction | undefined =>
  KEYMAP_ACTIONS.find((action) => action.id === id);

// Focused terminals claim keys before the window, so terminal scope never
// overlaps window.
const scopesOverlap = (a: KeymapScope, b: KeymapScope): boolean =>
  a === b ||
  (a !== "terminal" && b !== "terminal" && (a === "window" || b === "window"));

export interface Chord {
  readonly mod: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly key: string;
}

const NAMED_CODES: Readonly<Record<string, string>> = {
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Enter: "Enter",
  NumpadEnter: "Enter",
  Escape: "Escape",
  Tab: "Tab",
  Space: "Space",
  Backspace: "Backspace",
  Delete: "Delete",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
};

function keyOfCode(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1] ?? null;
  const digit = /^Digit(\d)$/.exec(code);
  if (digit) return digit[1] ?? null;
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  return NAMED_CODES[code] ?? null;
}

// A letter or digit is the one the layout types. Any other key is the
// physical one: Ctrl+` names the key left of 1, which many layouts don't type
// a backtick on.
function keyOfPress(e: KeyPress): string | null {
  const physical = keyOfCode(e.code);
  const typed = e.key.length === 1 ? e.key.toUpperCase() : "";
  // With Alt held, macOS Option and AltGr compose symbols, so fall back to the
  // physical key.
  if (/^[A-Z0-9]$/.test(typed) && !e.altKey) return typed;
  if (!/^(Key[A-Z]|Digit\d)$/.test(e.code)) return physical;
  // Shift on a digit produces punctuation, so fall back to the physical key.
  if (e.altKey || typed === "" || e.code.startsWith("Digit")) return physical;
  // Ignore letter keys typing ASCII punctuation (Dvorak), but fall back for
  // non-Latin scripts.
  return typed.charCodeAt(0) < 128 ? null : physical;
}

const KEYS = new Set([
  ...Object.values(NAMED_CODES),
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
]);

function parseChord(text: string): Chord | null {
  const parts = text.split("+");
  const key = parts.pop();
  if (key === undefined || !KEYS.has(key)) return null;
  const mods = new Set(parts);
  if (mods.size !== parts.length) return null;
  for (const mod of mods) {
    if (!["Mod", "Ctrl", "Alt", "Shift"].includes(mod)) return null;
  }
  return {
    mod: mods.has("Mod"),
    ctrl: mods.has("Ctrl"),
    alt: mods.has("Alt"),
    shift: mods.has("Shift"),
    key,
  };
}

function chordText(chord: Chord, mod = "Mod"): string {
  return [
    chord.mod && mod,
    chord.ctrl && "Ctrl",
    chord.alt && "Alt",
    chord.shift && "Shift",
    chord.key,
  ]
    .filter(Boolean)
    .join("+");
}

export interface HeldModifiers {
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}

export const NO_MODIFIERS: HeldModifiers = {
  meta: false,
  ctrl: false,
  alt: false,
  shift: false,
};

export const sameModifiers = (a: HeldModifiers, b: HeldModifiers): boolean =>
  a.meta === b.meta &&
  a.ctrl === b.ctrl &&
  a.alt === b.alt &&
  a.shift === b.shift;

interface Pressed extends HeldModifiers {
  readonly key: string;
}

function pressed(chord: Chord, mac: boolean): Pressed {
  return {
    meta: mac && chord.mod,
    ctrl: chord.ctrl || (!mac && chord.mod),
    alt: chord.alt,
    shift: chord.shift,
    key: chord.key,
  };
}

const samePressed = (a: Pressed, b: Pressed): boolean =>
  sameModifiers(a, b) && a.key === b.key;

export interface KeyPress {
  readonly code: string;
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

export function chordOfPress(e: KeyPress, mac: boolean): Chord | null {
  const key = keyOfPress(e);
  if (key === null || (!mac && e.metaKey)) return null;
  return {
    mod: mac ? e.metaKey : e.ctrlKey,
    ctrl: mac && e.ctrlKey,
    alt: e.altKey,
    shift: e.shiftKey,
    key,
  };
}

const MAC_KEYS: Readonly<Record<string, string>> = {
  Enter: "↩",
  Escape: "Esc",
  Tab: "⇥",
  Backspace: "⌫",
  Delete: "⌦",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
};

const OTHER_KEYS: Readonly<Record<string, string>> = {
  Escape: "Esc",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
};

const keyLabel = (key: string, mac: boolean): string =>
  (mac ? MAC_KEYS : OTHER_KEYS)[key] ?? key;

function chordLabel(chord: Chord, mac: boolean): string {
  const keys = pressed(chord, mac);
  if (mac) {
    return [
      keys.ctrl && "⌃",
      keys.alt && "⌥",
      keys.shift && "⇧",
      keys.meta && "⌘",
      keyLabel(keys.key, mac),
    ]
      .filter(Boolean)
      .join("");
  }
  return [
    keys.ctrl && "Ctrl",
    keys.alt && "Alt",
    keys.shift && "Shift",
    keyLabel(keys.key, mac),
  ]
    .filter(Boolean)
    .join("+");
}

const ARIA_KEYS: Readonly<Record<string, string>> = {
  Up: "ArrowUp",
  Down: "ArrowDown",
  Left: "ArrowLeft",
  Right: "ArrowRight",
};

function chordAria(chord: Chord, mac: boolean): string {
  const keys = pressed(chord, mac);
  return [
    keys.ctrl && "Control",
    keys.alt && "Alt",
    keys.shift && "Shift",
    keys.meta && "Meta",
    ARIA_KEYS[keys.key] ?? keys.key,
  ]
    .filter(Boolean)
    .join("+");
}

function chordAccelerator(chord: Chord): string {
  return chordText(chord, "CmdOrCtrl");
}

export interface Binding {
  readonly chord: Chord;
  readonly label: string;
  readonly aria: string;
  readonly matches: (e: KeyPress) => boolean;
  readonly heldKey: (held: HeldModifiers) => string | undefined;
}

export function bindingOf(
  chord: Chord,
  mac: boolean,
  taken: readonly Pressed[] = [],
  ctrlTwin = false,
): Binding {
  const keys = pressed(chord, mac);
  const twin: Pressed | null =
    ctrlTwin && keys.meta && !keys.ctrl
      ? { ...keys, meta: false, ctrl: true }
      : null;
  return {
    chord,
    label: chordLabel(chord, mac),
    aria: chordAria(chord, mac),
    matches: (e) => {
      const press = chordOfPress(e, mac);
      if (press === null) return false;
      const held = pressed(press, mac);
      if (samePressed(held, keys)) return true;
      if (twin && samePressed(held, twin)) {
        return !taken.some((other) => samePressed(other, held));
      }
      // Mod chords allow extra modifiers unless another overlapping binding
      // claims them. Non-Mac Ctrl+Alt is AltGr.
      return (
        chord.mod &&
        held.key === keys.key &&
        (!keys.meta || held.meta) &&
        (!keys.ctrl || held.ctrl) &&
        (!keys.alt || held.alt) &&
        (!keys.shift || held.shift) &&
        (mac || !(held.ctrl && held.alt) || (keys.ctrl && keys.alt)) &&
        !taken.some((other) => samePressed(other, held))
      );
    },
    heldKey: (held) =>
      !sameModifiers(held, NO_MODIFIERS) && sameModifiers(held, keys)
        ? keyLabel(keys.key, mac)
        : undefined,
  };
}

export function resolveKeymap(
  stored: Readonly<Record<string, string>> | undefined,
  { mac, desktop }: { mac: boolean; desktop: boolean },
): ReadonlyMap<string, Binding> {
  const chords = new Map<KeymapAction, Chord>();
  for (const action of KEYMAP_ACTIONS) {
    if (action.menu && !desktop) continue;
    const own = stored?.[action.id];
    const chord =
      (own === undefined ? null : parseChord(own)) ?? parseChord(action.chord);
    if (chord) chords.set(action, chord);
  }
  const keymap = new Map<string, Binding>();
  for (const [action, chord] of chords) {
    const taken = [...chords]
      .filter(
        ([other]) =>
          other !== action && scopesOverlap(action.scope, other.scope),
      )
      .map(([, held]) => pressed(held, mac));
    keymap.set(
      action.id,
      bindingOf(chord, mac, taken, action.ctrlTwin === true),
    );
  }
  return keymap;
}

// Drop menu accelerators claimed by a focused terminal so the OS menu does not
// intercept them.
export function menuAccelerators(
  keymap: ReadonlyMap<string, Binding>,
  inTerminal = false,
): Readonly<Record<string, string>> {
  const terminalChords = inTerminal
    ? [...TERMINAL_SCOPE_ACTIONS].flatMap((id) => {
        const binding = keymap.get(id);
        return binding ? [chordAccelerator(binding.chord)] : [];
      })
    : [];
  const accelerators: Record<string, string> = {};
  for (const action of KEYMAP_ACTIONS) {
    const binding = action.menu ? keymap.get(action.id) : undefined;
    if (!binding) continue;
    const accelerator = chordAccelerator(binding.chord);
    if (!terminalChords.includes(accelerator)) {
      accelerators[action.id] = accelerator;
    }
  }
  return accelerators;
}

const DEFAULT_KEYMAP = resolveKeymap(undefined, {
  mac: isMac,
  desktop: true,
});

export function defaultBinding(id: string): Binding {
  const binding = DEFAULT_KEYMAP.get(id);
  if (!binding) throw new Error(`No action ${id} in the keymap`);
  return binding;
}

export function conflictOf(
  keymap: ReadonlyMap<string, Binding>,
  id: string,
  chord: Chord,
  mac: boolean,
): KeymapAction | undefined {
  const action = actionOf(id);
  if (!action) return undefined;
  const keys = pressed(chord, mac);
  return KEYMAP_ACTIONS.find((other) => {
    if (other.id === id || !scopesOverlap(action.scope, other.scope)) {
      return false;
    }
    const held = keymap.get(other.id);
    return held !== undefined && samePressed(pressed(held.chord, mac), keys);
  });
}

interface KeymapRow {
  readonly id: string;
  readonly label: string;
  readonly keys: string;
  readonly own: boolean;
}

export interface KeymapGroup {
  readonly label: string;
  readonly rows: readonly KeymapRow[];
}

export function keymapGroups(
  keymap: ReadonlyMap<string, Binding>,
): KeymapGroup[] {
  const groups = new Map<KeymapScope, KeymapRow[]>();
  for (const action of KEYMAP_ACTIONS) {
    const binding = keymap.get(action.id);
    if (!binding) continue;
    const rows = groups.get(action.scope) ?? [];
    rows.push({
      id: action.id,
      label: action.label,
      keys: binding.label,
      own: chordText(binding.chord) !== action.chord,
    });
    groups.set(action.scope, rows);
  }
  return [...groups].map(([scope, rows]) => ({
    label: SCOPE_LABELS[scope],
    rows,
  }));
}

export function withBinding(
  stored: Readonly<Record<string, string>>,
  id: string,
  chord: Chord | null,
): Record<string, string> {
  const { [id]: _dropped, ...rest } = stored;
  const action = actionOf(id);
  if (!chord || !action || chordText(chord) === action.chord) return rest;
  return { ...rest, [id]: chordText(chord) };
}
